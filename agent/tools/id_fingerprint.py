"""
Boss直聘岗位日期分析工具

经过实测，Boss直聘的 Job ID 采用多分片架构，跨分片 ID 无法比较大小，
因此无法通过 ID 差值反推发布时间。

实际可用的日期信息来源：
  1. 移动端 URL 参数: date8=20250425  （最直接，100% 准确）
  2. PC 端链接：无明文日期，需配合 Agent 提示用户提供移动端链接

本工具优先解析 date8 参数，无法获取时返回提示。
"""

import re
from datetime import datetime, date


def _parse_date8(url: str) -> date | None:
    """从 URL 的 date8 参数提取日期，格式 YYYYMMDD"""
    match = re.search(r'[?&]date8=(\d{8})', url)
    if not match:
        return None
    try:
        return datetime.strptime(match.group(1), "%Y%m%d").date()
    except ValueError:
        return None


def _extract_job_id(url: str) -> str | None:
    """提取 job_detail 路径中的 ID 段"""
    match = re.search(r'/job_detail/([A-Za-z0-9]+)', url)
    return match.group(1) if match else None


def _detect_url_type(url: str) -> str:
    if 'zhipin.com/job_detail/' in url:
        return 'pc'
    if 'm.zhipin.com' in url and 'weijd-job' in url:
        return 'mobile'
    return 'unknown'


def analyze_job(url: str) -> dict:
    today = date.today()

    # ── 优先解析 date8 参数 ──────────────────────────────────────
    pub_date = _parse_date8(url)
    job_id = _extract_job_id(url)
    url_type = _detect_url_type(url)

    if pub_date:
        age_days = (today - pub_date).days
        age_days = max(0, age_days)

        if age_days < 30:
            risk_level, risk_label = "green",  "🟢 低风险 · 新鲜岗位"
        elif age_days < 90:
            risk_level, risk_label = "yellow", "🟡 中风险 · 需关注"
        else:
            risk_level, risk_label = "red",    "🔴 高风险 · 疑似僵尸岗"

        return {
            "source": "date8",
            "job_id": job_id or "unknown",
            "publish_date": pub_date.strftime("%Y-%m-%d"),
            "estimated_age_days": age_days,
            "risk_level": risk_level,
            "risk_label": risk_label,
            "detail": (
                f"岗位发布日期：{pub_date.strftime('%Y-%m-%d')}，"
                f"距今已 {age_days} 天。"
            ),
        }

    # ── 无 date8：提示用户提供移动端链接 ────────────────────────
    if url_type == 'pc':
        return {
            "source": "none",
            "job_id": job_id or "unknown",
            "risk_level": "unknown",
            "risk_label": "⚪ 需要更多信息",
            "detail": (
                "PC 端链接中未包含发布日期信息。"
                "请在手机 Boss 直聘 App 中打开该岗位，"
                "点击分享 → 复制链接，链接中会包含 date8 日期参数。"
            ),
            "suggestion": "提供手机端分享链接可获得精确的发布日期分析。",
        }

    if url_type == 'mobile':
        return {
            "source": "none",
            "job_id": job_id or "unknown",
            "risk_level": "unknown",
            "risk_label": "⚪ 链接中无日期",
            "detail": "移动端链接中未找到 date8 日期参数，请重新从 App 分享获取完整链接。",
            "suggestion": "在 Boss App 中打开岗位 → 右上角分享 → 复制链接。",
        }

    return {"error": "无法识别链接格式，请输入 Boss直聘岗位链接。"}

