"""Own pictures for the page header and the rooms.

Pictures are stored in <config>/heating_captain/images and served to logged-in users only.
File names carry a random part, so browsers may cache them forever.
"""

from __future__ import annotations

import base64
import binascii
import re
import secrets
import shutil
from http import HTTPStatus
from pathlib import Path

from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant

IMAGE_DIR = "heating_captain/images"
IMAGE_URL = "/api/heating_captain/image"
MAX_BYTES = 3 * 1024 * 1024
NAME_RE = re.compile(r"^[a-z0-9_-]{1,80}\.(jpg|png|webp)$")
TARGET_RE = re.compile(r"^(header|room:[A-Za-z0-9_\-]{1,80})$")


def image_dir(hass: HomeAssistant) -> Path:
    return Path(hass.config.path(IMAGE_DIR))


def sniff(data: bytes) -> str | None:
    """File type from the content (never from a file name)."""
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def decode(payload: str) -> tuple[bytes, str]:
    """Decode a data URL or plain base64 and check size and type."""
    if "," in payload and payload.startswith("data:"):
        payload = payload.split(",", 1)[1]
    try:
        data = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as err:
        raise ValueError("image") from err
    if not data or len(data) > MAX_BYTES:
        raise ValueError("image_size")
    ext = sniff(data)
    if ext is None:
        raise ValueError("image_type")
    return data, ext


def file_name(target: str, ext: str) -> str:
    slug = "header" if target == "header" else "room-" + re.sub(r"[^a-z0-9_-]", "", target.split(":", 1)[1].lower())[:60]
    return f"{slug}-{secrets.token_hex(6)}.{ext}"


def write(folder: Path, name: str, data: bytes) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(data)


def remove(folder: Path, name: str | None) -> None:
    if name and NAME_RE.match(name):
        (folder / name).unlink(missing_ok=True)


def remove_all(folder: Path) -> None:
    shutil.rmtree(folder, ignore_errors=True)


class HeatingCaptainImageView(HomeAssistantView):
    """Serves the uploaded pictures (logged-in users only)."""

    url = IMAGE_URL + "/{name}"
    name = "api:heating_captain:image"
    requires_auth = True

    async def get(self, request: web.Request, name: str) -> web.StreamResponse:
        if not NAME_RE.match(name):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        hass: HomeAssistant = request.app["hass"]
        path = image_dir(hass) / name
        if not await hass.async_add_executor_job(path.is_file):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        return web.FileResponse(path, headers={"Cache-Control": "private, max-age=31536000, immutable"})
