from __future__ import annotations

from datetime import datetime
from typing import Any


class CompleteExamplePlugin:
    def on_start(self, context: Any) -> None:
        starts = context.get_setting("lifecycle.starts", 0) + 1
        context.set_setting("lifecycle.starts", starts)
        context.set_setting("lifecycle.running", True)
        context.logger.info("Complete example started for the %s time", starts)

    def on_stop(self, context: Any) -> None:
        stops = context.get_setting("lifecycle.stops", 0) + 1
        context.set_setting("lifecycle.stops", stops)
        context.set_setting("lifecycle.running", False)
        context.logger.info("Complete example stopped")


def setup(context: Any) -> CompleteExamplePlugin:
    if context.get_setting("counter.value", None) is None:
        context.set_setting("counter.value", 0)

    def increment(payload: Any) -> dict[str, Any]:
        request = payload if isinstance(payload, dict) else {}
        values = request.get("values") if isinstance(request.get("values"), dict) else {}
        step = values.get("step", request.get("step", 1))
        if type(step) is not int or not -1000 <= step <= 1000:
            raise ValueError("step must be an integer between -1000 and 1000")
        value = context.get_setting("counter.value", 0) + step
        context.set_setting("counter.value", value)
        return {
            "count": value,
            "source": request.get("source", "action"),
            "plugin_id": context.plugin_id,
        }

    def get_status(_payload: Any) -> dict[str, Any]:
        return {
            "count": context.get_setting("counter.value", 0),
            "starts": context.get_setting("lifecycle.starts", 0),
            "stops": context.get_setting("lifecycle.stops", 0),
            "running": context.get_setting("lifecycle.running", False),
            "data_path": str(context.data_path),
        }

    def widget_refresh(payload: Any) -> dict[str, Any]:
        request = payload if isinstance(payload, dict) else {}
        settings = request.get("settings") if isinstance(request.get("settings"), dict) else {}
        cities = {
            "beijing": "北京",
            "shanghai": "上海",
            "guangzhou": "广州",
        }
        city = settings.get("city", "beijing")
        city_label = cities.get(city, "北京")
        now = datetime.now()
        day_progress = round((now.hour * 60 + now.minute) / 14.4, 1)
        return {
            "data": {
                "city": city_label,
                "temperature": 18 + (hash(city) % 12),
                "condition": "晴",
                "humidity": 40 + (now.minute % 20),
                "count": context.get_setting("counter.value", 0),
                "day_progress": day_progress,
            }
        }

    def record_wallpaper(payload: Any) -> None:
        if not isinstance(payload, dict):
            return
        context.set_setting("wallpaper.last", {
            "path": str(payload.get("path", "")),
            "filename": str(payload.get("filename", "")),
            "source": str(payload.get("source", "")),
        })

    def get_announcements(_payload: Any) -> list[dict[str, Any]]:
        return [{
            "id": "welcome-2026",
            "title": "完整示例插件已启用",
            "content_markdown": "感谢启用完整示例插件。\n\n这是一条由插件动作接口返回的演示公告；可以在资源商店的公告区域查看，并按公告 ID 与时间选择不再提醒。",
            "priority": "normal",
        }]

    context.register_action("get-announcements", get_announcements)
    context.register_action("increment", increment)
    context.register_action("get-status", get_status)
    context.register_action("widget-refresh", widget_refresh)
    context.subscribe_event("wallpaper-changed", record_wallpaper)
    return CompleteExamplePlugin()
