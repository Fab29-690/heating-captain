"""Local Connect 3.0 readers. No HA imports and no access to device services."""


def _check_envelope(snapshot, plugin, entry):
    if (snapshot["schema_version"] != "3.0" or snapshot["plugin_id"] != plugin
            or snapshot.get("config_entry_id", entry) != entry):
        raise ValueError("Unexpected provider")


def live_key(capability, field):
    """Keep offsets, plans and control flags separate from live readings."""
    if not field:
        return capability
    return {
        ("room.temperature","temperature"):"room.temperature",
        ("room.climate","humidity"):"room.humidity",
        ("heating.demand","heating_active"):"heating.demand",
        ("heating.demand","cooling_active"):"cooling.demand",
        ("heating.target","reported"):"heating.target",
        ("shutter.state","position"):"shutter.position",
        ("shutter.state","state"):"shutter.state",
        ("window.state","opened"):"window.state",
    }.get((capability,field))


def canonical(snapshot, plugin, entry):
    """Unpack named observations for consumers of scalar measurements."""
    _check_envelope(snapshot, plugin, entry)
    if not isinstance(snapshot["rooms"], list) or len(snapshot["rooms"]) > 2000:
        raise ValueError("Rooms")
    rooms = []
    for room in snapshot["rooms"]:
        caps = {}
        for key, items in room["capabilities"].items():
            if not isinstance(items, list) or len(items) > 1024:
                raise ValueError("Readings")
            rows = caps[key] = []
            for item in items:
                ref = item["source"]
                if not isinstance(ref, dict):
                    raise ValueError("Source")
                if "measured_at" in item:
                    if ref.get("plugin_id") != plugin or ref.get("config_entry_id") != entry:
                        raise ValueError("Source identity")
                    source = dict(entity_id=None, entity_registry_id=None, device_id=None,
                                  area_id=room["area_id"], floor_id=room["floor_id"])
                    source.update(ref)
                    if source["area_id"] != room["area_id"] or source["floor_id"] != room["floor_id"]:
                        raise ValueError("Source area")
                    stamp = item["measured_at"]
                    if stamp is None and item["kind"] == "calculated" and plugin == "fab3d":
                        stamp = snapshot["generated_at"]
                    rows.append(dict(item, source=source, measured_at=stamp))
                    continue
                if (snapshot.get("config_entry_id") != entry or len(item) < 2
                        or ref.get("area_id") != room["area_id"]
                        or ref.get("floor_id",room["floor_id"]) != room["floor_id"]
                        or ref.get("plugin_id",plugin) != plugin or ref.get("config_entry_id",entry) != entry):
                    raise ValueError("Nested source identity")
                source = dict(ref, plugin_id=plugin, config_entry_id=entry)
                for field, reading in item.items():
                    if field == "source":
                        continue
                    if set(reading) != {"value","quality","observed_at","kind","unit"}:
                        raise ValueError("Observation")
                    if len(rows) >= 1024:
                        raise ValueError("Too many observations")
                    rows.append(dict(reading, source=source, field=field, measured_at=reading["observed_at"]))
        rooms.append(dict(room, capabilities=caps))
    return dict(snapshot, rooms=rooms)


def named(snapshot, plugin, entry):
    """Map scalar providers to named observations for the facade reader."""
    _check_envelope(snapshot, plugin, entry)
    names = {"room.temperature":"temperature", "heating.target":"target",
             "room.illuminance":"lux", "room.geometry":"floor_area", "window.geometry":"area"}
    rooms = []
    for room in snapshot["rooms"]:
        caps = {}
        for cap, items in room["capabilities"].items():
            if not isinstance(items,list):
                raise ValueError("Observations")
            rows = caps[cap] = []
            for item in items:
                if "measured_at" not in item:
                    rows.append(item)
                    continue
                src = item["source"]
                if src.get("plugin_id") != plugin or src.get("config_entry_id") != entry:
                    raise ValueError("Provider mismatch")
                ref = dict(entity_id=None, device_id=None, area_id=room["area_id"])
                ref.update(src)
                if ref["area_id"] != room["area_id"] or ref.get("floor_id",room["floor_id"]) != room["floor_id"]:
                    raise ValueError("Area mismatch")
                stamp = item["measured_at"]
                if stamp is None and item["kind"] == "calculated" and plugin == "fab3d":
                    stamp = snapshot["generated_at"]
                reading = {k:item[k] for k in ("value","unit","kind","quality")}
                if reading["quality"] == "stale":
                    reading["value"] = None
                rows.append({"source":ref,names.get(cap,"reading"):dict(reading,observed_at=stamp)})
        rooms.append(dict(room,capabilities=caps))
    return dict(snapshot,rooms=rooms)
