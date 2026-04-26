"""
僵尸岗探测 Agent
数据来源优先级：
  1. 爬取 Boss 页面 _PAGE_DATA.lastModifyTime（最准确）
  2. URL date8 参数（次选，但实为分享当天日期，不可靠）
  3. 无法获取时返回提示
"""

import os
import json
import requests as req
from dotenv import load_dotenv
from agent.tools.boss_scraper import fetch_job_info
from agent.tools.id_fingerprint import analyze_job

load_dotenv()

API_KEY  = os.getenv("SILICONFLOW_API_KEY")
BASE_URL = os.getenv("SILICONFLOW_BASE_URL", "https://api.siliconflow.cn/v1")
MODEL    = os.getenv("SILICONFLOW_MODEL", "deepseek-ai/DeepSeek-V3")

SYSTEM_PROMPT = """你是一个专业的求职风险分析师，专门识别 Boss直聘上的僵尸岗和 KPI 岗。
根据岗位数据给出：
1. reasoning：2-3句话解释风险判断依据
2. suggestion：1-2句话给求职者的具体建议

用中文回复，输出合法 JSON：{"reasoning": "...", "suggestion": "..."}
不要输出任何其他内容。"""


def _risk_level(age_days: int) -> tuple[str, str]:
    if age_days < 30:
        return "green", "🟢 低风险 · 新鲜岗位"
    elif age_days < 90:
        return "yellow", "🟡 中风险 · 需关注"
    else:
        return "red", "🔴 高风险 · 疑似僵尸岗"


def _call_llm(job_name: str, company: str, age_days: int,
              risk_label: str, active_desc: str) -> dict:
    user_msg = (
        f"岗位：{job_name}（{company}）\n"
        f"发布至今：{age_days} 天\n"
        f"风险等级：{risk_label}\n"
        f"HR 活跃状态：{active_desc or '未知'}\n"
        "请给出推理过程和避雷建议。"
    )
    try:
        resp = req.post(
            f"{BASE_URL}/chat/completions",
            headers={"Authorization": f"Bearer {API_KEY}",
                     "Content-Type": "application/json"},
            json={
                "model": MODEL,
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user",   "content": user_msg},
                ],
                "temperature": 0.3,
                "max_tokens": 300,
            },
            timeout=30,
        )
        resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"].strip()
        start, end = content.find("{"), content.rfind("}") + 1
        if start != -1 and end > start:
            return json.loads(content[start:end])
    except Exception:
        pass

    # LLM 失败时的默认文案
    defaults = {
        "green":  ("该岗位发布时间较近，属于新鲜岗位，HR 活跃度正常。",
                   "可以放心投递，建议尽快行动。"),
        "yellow": (f"该岗位已存续 {age_days} 天，处于需要关注的区间。",
                   "投递前可在脉脉或小红书搜索该公司近期面经，确认岗位真实性。"),
        "red":    (f"该岗位已存续 {age_days} 天，远超正常招聘周期，高度疑似僵尸岗或 KPI 岗。",
                   "建议谨慎投递，优先选择同类公司的新鲜岗位。"),
    }
    level = "green" if age_days < 30 else ("yellow" if age_days < 90 else "red")
    r, s = defaults[level]
    return {"reasoning": r, "suggestion": s}


def detect_zombie_job(url: str) -> dict:
    """分析 Boss直聘岗位链接，返回完整风险报告"""

    # ── Step 1: 爬取真实发布时间 ──────────────────────────────────
    scraped = fetch_job_info(url)

    if "error" not in scraped:
        age_days   = scraped["age_days"]
        risk_level, risk_label = _risk_level(age_days)
        llm = _call_llm(
            scraped["job_name"], scraped["company"],
            age_days, risk_label, scraped.get("active_desc", "")
        )
        return {
            "source":       "scrape",
            "job_name":     scraped["job_name"],
            "company":      scraped["company"],
            "publish_date": scraped["publish_date"],
            "estimated_age_days": age_days,
            "active_desc":  scraped.get("active_desc", ""),
            "location":     scraped.get("location", ""),
            "risk_level":   risk_level,
            "risk_label":   risk_label,
            "reasoning":    llm.get("reasoning", ""),
            "suggestion":   llm.get("suggestion", ""),
            "detail": (
                f"岗位「{scraped['job_name']}」发布于 {scraped['publish_date']}，"
                f"距今已 {age_days} 天。HR 活跃状态：{scraped.get('active_desc', '未知')}。"
            ),
        }

    # ── Step 2: 爬取失败，降级到 date8（不可靠，仅作提示） ─────────
    fallback = analyze_job(url)
    scrape_err = scraped["error"]

    if fallback.get("risk_level") == "unknown":
        return {
            **fallback,
            "reasoning": f"页面爬取失败（{scrape_err}），且链接中无可靠日期信息。",
            "suggestion": fallback.get("suggestion", "请稍后重试或更换链接格式。"),
        }

    # date8 存在但不可靠，加警告
    return {
        **fallback,
        "warning": f"注意：date8 参数为分享时的日期，非岗位发布日期（爬取失败：{scrape_err}）",
        "reasoning": f"页面爬取失败（{scrape_err}），以下分析基于 URL 参数，仅供参考。",
        "suggestion": fallback.get("suggestion", ""),
    }
