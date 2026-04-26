"""
Boss直聘岗位信息爬取工具
通过 Playwright 拦截 API 响应，直接获取 addTime/updateTime。
"""

import re
import datetime


def _normalize_url(url: str) -> str:
    """统一转为 PC 端 URL（API 拦截在 PC 端更稳定）"""
    # 移动端转 PC 端
    if "m.zhipin.com" in url:
        match = re.search(r"weijd-job/([A-Za-z0-9]+)", url)
        if match:
            job_id = match.group(1)
            return f"https://www.zhipin.com/job_detail/{job_id}.html"
    # 已经是 PC 端，去掉 query string
    if "zhipin.com/job_detail" in url:
        return url.split("?")[0]
    return url


def fetch_job_info(url: str) -> dict:
    """
    用 Playwright 拦截 Boss API 响应，获取岗位真实发布时间。
    成功: job_name, company, publish_date, age_days, active_desc, location
    失败: error
    """
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return {"error": "缺少 Playwright 依赖，请运行: pip install playwright && playwright install chromium"}

    pc_url = _normalize_url(url)
    result = {"error": "未捕获到 API 响应，可能触发了验证码或网络超时"}

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                user_agent=(
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/120.0.0.0 Safari/537.36"
                )
            )
            page = context.new_page()

            # 拦截 API 响应
            def handle_response(response):
                nonlocal result
                # Boss PC 端岗位详情 API
                if "wapi/zpgeek/job/detail" in response.url or "wapi/zpgeek/view/job/detail" in response.url:
                    try:
                        data = response.json()
                        zp_data = data.get("zpData", {})
                        job_info = zp_data.get("jobInfo", {})

                        add_time = job_info.get("addTime") or job_info.get("lastModifyTime")
                        if not add_time:
                            return

                        pub_dt = datetime.datetime.fromtimestamp(int(add_time) / 1000)
                        pub_date_str = pub_dt.strftime("%Y-%m-%d")
                        age_days = max(0, (datetime.datetime.now() - pub_dt).days)

                        # 提取其他字段
                        job_name = job_info.get("jobName") or zp_data.get("jobCard", {}).get("jobName", "未知")
                        company = job_info.get("brandName") or zp_data.get("brandComInfo", {}).get("brandName", "未知")
                        city = job_info.get("cityName") or ""
                        area = job_info.get("areaDistrict") or ""
                        active_desc = job_info.get("activeTimeDesc") or ""

                        result = {
                            "job_name":     job_name,
                            "company":      company,
                            "publish_date": pub_date_str,
                            "age_days":     age_days,
                            "active_desc":  active_desc,
                            "location":     city + area,
                            "raw_ts":       add_time,
                        }
                    except Exception as e:
                        result = {"error": f"API 数据解析失败: {str(e)}"}

            page.on("response", handle_response)

            # 访问页面
            page.goto(pc_url, wait_until="networkidle", timeout=30000)
            page.wait_for_timeout(3000)  # 等待 API 响应

            browser.close()
            return result

    except Exception as e:
        return {"error": f"爬取异常: {str(e)}"}
