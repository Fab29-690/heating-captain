"""Captain Connect 3.1 on the Home Assistant event loop: read partners, compare, hint, pause.

This file is identical in all plugins. Change it in all of them or in none.
It never calls a Home Assistant service and never moves or switches a device. Following the house
mode only hands the choice to the plugin that asked for it, and only after a person switched it on.
"""

from __future__ import annotations

from asyncio import Lock
from datetime import timedelta
from inspect import getattr_static
import logging
from time import monotonic

from homeassistant.core import callback
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

from . import captain_contract as contract

_LOGGER = logging.getLogger(__name__)
CACHE = 5
HOUSE_EVENT = "captain_house_mode"
MAX_ACCEPTED = 500
NAMES = {"shutter_captain": "Shutter Captain", "heating_captain": "Heating Captain",
         "light_captain": "Light Captain", "fab3d": "3D Captain", contract.HOME_ASSISTANT: "Home Assistant"}


def supported(adapter):
    """True when a partner offers the 3.1 format."""
    return adapter is not None and getattr_static(adapter, "get_snapshot_v31", None) is not None


def adapter_of(entry):
    """The partner's 3.1 adapter, or None for an older or unloaded plugin."""
    if getattr(entry.state, "value", entry.state) != "loaded":
        return None
    adapter = getattr(getattr(entry, "runtime_data", None), "captain_connect", None)
    return adapter if supported(adapter) else None


def read_partner(entry, area_id=None):
    """Read one partner. Returns (values, issues, accepted) or raises ValueError."""
    adapter = adapter_of(entry)
    if adapter is None:
        raise ValueError("no_adapter")
    return contract.read(adapter.get_snapshot_v31(area_id), entry.domain, entry.entry_id)


def local(value):
    """A UTC text as wall clock time of the home, for display. A browser may be in another time zone."""
    when = dt_util.parse_datetime(value) if value else None
    return dt_util.as_local(when).strftime("%Y-%m-%dT%H:%M") if when else None


def _house(raw, plugin, issues):
    """The house mode of a snapshot. A wrong one is listed and never costs the other values."""
    try:
        return contract.read_house(raw, plugin)
    except ValueError:
        issues.append(("house", None))
        return None


class Follower:
    """Adopt the house mode chosen in 3D Captain, once per choice and only when switched on.

    A manual change afterwards stays, also across a restart. If this plugin no longer suits the choice
    before, a new one is not adopted unasked: 3D Captain shows the difference and offers to adopt it.
    defaults: type of mode to action. valid(action): whether the plugin still knows the action.
    matches(action): whether the plugin is in that state now. fits(): the types its own mode is right
    for, None if that is unknown. apply(action, confirmed): coroutine that changes only this plugin,
    confirmed after "adopt" in 3D Captain. save(): keep self.stored.
    """

    def __init__(self, hass, stored, *, defaults, valid, matches, fits, apply, save):
        stored = stored if isinstance(stored, dict) else {}
        self.hass, self.defaults, self.valid, self.save = hass, defaults, valid, save
        self.matches, self.fits, self.apply = matches, fits, apply
        self.on = stored.get("on") is True
        self.map = {k: v for k, v in stored["map"].items() if isinstance(k, str) and isinstance(v, str)
                    } if isinstance(stored.get("map"), dict) else {}
        self.done = stored.get("done") if isinstance(stored.get("done"), str) else None
        self.last = stored.get("last") if isinstance(stored.get("last"), dict) else None
        # The latest choice that meant something here, as [mode, base].
        before = stored.get("before")
        self.before = before if isinstance(before, list) and len(before) == 2 and all(isinstance(b, str) for b in before) else None
        self.chosen = None
        self.asks = False
        self.running = 0
        self.answered = None
        self.lock = Lock()

    @property
    def stored(self):
        return dict(on=self.on, map=dict(self.map), done=self.done, last=self.last, before=self.before)

    def usable(self, action):
        return action == contract.KEEP or bool(self.valid(action))

    def default(self, base):
        action = self.defaults.get(base, contract.KEEP)
        return action if self.usable(action) else contract.KEEP

    def action(self, mode, base):
        """The assignment of exactly this mode, else of its type, else the suggestion."""
        for key in (mode, base):
            if key in self.map and self.usable(self.map[key]):
                return self.map[key]
        return self.default(base)

    def suits(self, mode, base):
        """Whether this plugin is where the mode wants it. An own assignment counts exactly, the
        suggestion also accepts every state the plugin itself considers right."""
        action = self.action(mode, base)
        if action == contract.KEEP or self.matches(action):
            return True
        own = any(key in self.map and self.usable(self.map[key]) for key in (mode, base))
        return not own and base in (self.fits() or ())

    @staticmethod
    def _mark(chosen):
        return f'{chosen["mode"]} {chosen["since"]}'

    @property
    def until(self):
        """When the residents are back, while this plugin is in the vacation it adopted, else None.

        Read it whenever it is needed: the return may be moved at any time without a new choice."""
        chosen = self.chosen
        if not self.on or not chosen or not chosen.get("until") or self._mark(chosen) != self.done:
            return None
        return chosen["until"] if self.suits(chosen["mode"], chosen["base"]) else None

    def report(self):
        """The part of this plugin's house block that depends on the choice in 3D Captain."""
        fits, chosen = self.fits(), self.chosen
        dealt = bool(self.on and chosen and self._mark(chosen) == self.done)
        if dealt:
            fits = set(fits or ()) - {chosen["base"]}
            if self.suits(chosen["mode"], chosen["base"]):
                fits.add(chosen["base"])
        until = None if self.running else self.until
        return dict(fits=fits, follows=self.on, since=chosen["since"] if dealt and not self.running else None,
                    **({"until": until} if until else {}))

    @callback
    def update(self, chosen, own=None):
        """chosen: the block of 3D Captain, or None while it is missing or not released.

        own: the house block of this plugin, None if it shares no mode and so nobody could answer.
        Returns True if a new choice was dealt with.
        """
        self.chosen, self.asks = chosen, own is not None
        if not self.on or not chosen:
            return False
        mark, mode, base = self._mark(chosen), chosen["mode"], chosen["base"]
        action = self.action(mode, base)
        new = mark != self.done
        if new:
            go = own is None or self.before is None or self.suits(*self.before)
            self.done = mark
            if action != contract.KEEP:
                self.before = [mode, base]
        else:
            # The answer names one difference. Once that is gone, the answer is void.
            answer = chosen["apply"].get(own["plugin_id"]) if own and not self.running else None
            go = bool(answer and answer["at"] != self.answered
                      and answer["signature"] == contract.house_signature(chosen, own))
            if not go:
                return False
            self.answered = answer["at"]
        if go:
            self.last = dict(mode=mode, name=chosen["name"], action=action, at=contract.utc(), ok=True)
            self.running += 1
            self.hass.async_create_task(self._run(mark, action, not new))
        self.save()
        return new

    async def _run(self, mark, action, confirmed):
        try:
            async with self.lock:
                if mark == self.done and self.on:
                    await self.apply(action, confirmed)
                    if action == contract.KEEP and self.before and not self.suits(*self.before):
                        # Leaving the mode before moved this plugin, not a person.
                        self.before = None
                        self.save()
        except Exception:
            _LOGGER.exception("The house mode could not be adopted")
            if self.last and mark == self.done:
                self.last = dict(self.last, ok=False)
                self.save()
        finally:
            self.running -= 1

    def configure(self, on, table):
        """Store new settings. A changed assignment of the current mode counts at once."""
        if type(on) is not bool or not isinstance(table, dict) or len(table) > contract.MAX_MODES + len(contract.BASES):
            raise ValueError("Invalid house mode settings")
        for mode, action in table.items():
            if not isinstance(mode, str) or not contract.MODE.fullmatch(mode) or not isinstance(action, str) or not self.usable(action):
                raise ValueError("Invalid house mode assignment")
        chosen, before = self.chosen, None
        if chosen and self.on:
            before = self.action(chosen["mode"], chosen["base"])
        self.on, self.map = on, dict(table)
        if not on or chosen and before != self.action(chosen["mode"], chosen["base"]):
            # Saving this is a decision, nothing to ask about.
            self.done = self.before = None
        self.save()
        self.update(chosen)

    def state(self):
        """For the panel of this plugin."""
        modes = (self.chosen or {}).get("modes") or [dict(id=b, name=None, base=b) for b in contract.BASES]
        chosen = self.chosen
        differs = bool(self.on and chosen and self._mark(chosen) == self.done and not self.running
                       and not self.suits(chosen["mode"], chosen["base"]))
        return dict(on=self.on, map=dict(self.map), last=self.last, differs=differs, asks=self.asks,
                    chosen=dict({k: chosen[k] for k in ("mode", "name", "base", "since")}, back=local(chosen.get("until")))
                    if chosen else None,
                    modes=[dict(m, default=self.action(m["base"], m["base"]) if m["id"] != m["base"] else self.default(m["base"]))
                           for m in modes])


class Exchange:
    """One per plugin. registries: entity, device, area and floor registry.

    snapshot() returns this plugin's own 3.1 snapshot, or None while Captain Connect is off.
    """

    def __init__(self, hass, plugin, entry_id, snapshot, registries, url, *, accepted=(), changed=None):
        self.hass = hass
        self.plugin = plugin
        self.entry_id = entry_id
        self.snapshot = snapshot
        self.entities, self.devices, self.areas, self.floors = registries
        self.url = url
        self.changed = changed
        self.accepted = [s for s in accepted if isinstance(s, str) and len(s) == 16][-MAX_ACCEPTED:]
        self.tracker = contract.Tracker()
        self.deviations = []
        self.partners = {}
        self.houses = []
        self.until = None
        self.reported = set()
        self.updated = None
        self.unsub = None
        self.listen = None
        self.follower = None
        self.closed = False

    # --- Lifecycle

    def start(self):
        if self.unsub is None:
            self.unsub = async_track_time_interval(self.hass, self._tick, timedelta(minutes=1))
            if self.follower:
                # Only a hint to read again. What counts is the released block of 3D Captain.
                self.listen = self.hass.bus.async_listen(HOUSE_EVENT, self._tick)
        self.refresh()

    def close(self):
        self.closed = True
        if self.unsub:
            self.unsub()
            self.unsub = None
        if self.listen:
            self.listen()
            self.listen = None
        for issue in self.reported:
            ir.async_delete_issue(self.hass, self.plugin, issue)
        self.reported = set()
        self.deviations = []

    @callback
    def _tick(self, _now=None):
        self.refresh()

    # --- Reading and comparing

    def _entries(self):
        return [e for e in self.hass.config_entries.async_entries() if e.domain in contract.PLUGINS]

    def _registry_areas(self, values):
        result = {}
        for item in values:
            source = item["source"]
            entry = self.entities.async_get(source["entity_id"]) if source["entity_id"] else None
            if item["field"] != "device.area" or not entry or entry.id != source["entity_registry_id"]:
                continue
            device = self.devices.async_get(entry.device_id) if entry.device_id else None
            if area := entry.area_id or (device.area_id if device else None):
                result[entry.id] = area
        return result

    def _registry_floors(self, values):
        result = {}
        for area_id in {item["area_id"] for item in values}:
            if area := self.areas.async_get_area(area_id):
                known = area.floor_id and self.floors.async_get_floor(area.floor_id)
                result[area_id] = area.floor_id if known else None
        return result

    @callback
    def refresh(self):
        """Read every released value once and update the hints. Never raises: control paths call it."""
        if self.closed:
            return
        self.updated = monotonic()
        try:
            self._refresh()
        except Exception:
            _LOGGER.exception("Captain Connect comparison failed")

    def _refresh(self):
        own = self.snapshot()
        if own is None:
            self._report([])
            self.tracker = contract.Tracker()
            self.deviations, self.partners, self.houses, self.until = [], {}, [], None
            if self.follower:
                self.follower.update(None)
            return
        values, _, _ = contract.read(own, self.plugin, self.entry_id)
        houses = [_house(own, self.plugin, [])]
        confirmed = {signature: self.plugin for signature in self.accepted}
        partners, leader = {}, self.plugin
        for entry in self._entries():
            if entry.domain == self.plugin or adapter_of(entry) is None:
                continue
            if contract.PLUGINS.index(entry.domain) < contract.PLUGINS.index(leader):
                leader = entry.domain
            try:
                raw = adapter_of(entry).get_snapshot_v31()
                more, issues, accepted = contract.read(raw, entry.domain, entry.entry_id)
            except Exception:  # A broken partner must never stop this plugin.
                _LOGGER.debug("Captain Connect partner %s is unreadable", entry.domain, exc_info=True)
                partners[entry.domain] = dict(status="error", issues=[["invalid", None]])
                continue
            values.extend(more)
            houses.append(_house(raw, entry.domain, issues))
            for signature in accepted:
                confirmed.setdefault(signature, entry.domain)
            partners[entry.domain] = dict(
                status="connected" if more or houses[-1] else "permission_required", issues=[list(i) for i in issues[:50]])
        self.houses = [h for h in houses if h]
        chosen = next((h for h in self.houses if h["plugin_id"] == contract.HOUSE), None)
        until = chosen["until"] if chosen else None
        if self.follower:
            mine = next((h for h in self.houses if h["plugin_id"] == self.plugin), None)
            if self.follower.update(chosen, mine) and mine:
                # The own block was built before the new choice was known.
                fresh = _house(self.snapshot(), self.plugin, [])
                self.houses = [fresh if h is mine else h for h in self.houses if h is not mine or fresh]
        found = contract.compare(values, self._registry_areas(values), self._registry_floors(values), self.houses)
        deviations = [
            dict(item, accepted_by=confirmed.get(item["signature"]))
            for item in self.tracker.update(found, monotonic(), confirmed)
        ]
        self._report(deviations if leader == self.plugin else [])
        if (deviations, partners, until) != (self.deviations, self.partners, self.until):
            self.deviations, self.partners, self.until = deviations, partners, until
            if self.changed:
                self.changed()

    # --- Pause: only joint automation, only the affected device

    def paused(self, *entity_ids):
        """Rules that currently forbid joint automation for these entities."""
        if self.closed:
            return []
        if self.updated is None or monotonic() - self.updated > CACHE:
            self.refresh()
        ids = {e for e in entity_ids if e}
        return sorted({d["rule"] for d in self.deviations
                       if d["pause"] and not d["accepted"] and d["entity_id"] in ids})

    # --- "Intended": the same confirmation counts in every plugin

    def accept(self, signature, accepted=True):
        """Store or withdraw a confirmation. The caller saves self.accepted."""
        known = {d["signature"] for d in self.deviations}
        if type(accepted) is not bool or signature not in known:
            raise ValueError("Unknown deviation")
        self.accepted = [s for s in self.accepted if s != signature]
        if accepted:
            self.accepted = [*self.accepted, signature][-MAX_ACCEPTED:]
        self.refresh()

    # --- Home Assistant Repairs, written by one plugin only

    def _name(self, rule, value):
        if value is None:
            return "–"
        if rule == "device.area":
            area = self.areas.async_get_area(value)
            return area.name if area else value
        if rule == "room.floor":
            floor = self.floors.async_get_floor(value)
            return floor.name if floor else value
        if rule == "cover.thermostat":
            return self._entity(value)
        return f"{value:g}°"

    def _entity(self, entity_id):
        state = self.hass.states.get(entity_id)
        return (state.attributes.get("friendly_name") if state else None) or entity_id

    def _report(self, deviations):
        current = set()
        for item in deviations:
            if item["accepted"] or not item["repair"]:
                continue
            issue = "connect_" + item["signature"]
            current.add(issue)
            if issue in self.reported:
                continue
            rule = item["rule"]
            subject = self._entity(item["entity_id"]) if item["entity_id"] else self._name("device.area", item["area_id"])
            ir.async_create_issue(
                self.hass, self.plugin, issue,
                is_fixable=False, severity=ir.IssueSeverity.WARNING, learn_more_url=self.url,
                translation_key="connect_" + rule.replace(".", "_"),
                translation_placeholders=dict(
                    subject=subject,
                    values="\n".join(
                        f"- {NAMES[s['plugin_id']]}: {self._name(rule, s['value'])}" for s in item["sides"]),
                ),
            )
        for issue in self.reported - current:
            ir.async_delete_issue(self.hass, self.plugin, issue)
        self.reported = current
