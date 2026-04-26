# OfferMate AI

一个基于 Flask + Coze API 的智能求职助手网站，提供简历职位匹配分析、AI 聊天、求职避雷社区和公司融资解读等功能，配备高端深色模式 UI 与流体光标特效。

## 功能模块

| 路由 | 页面 | 说明 |
|------|------|------|
| `/` | 简历优化 | 上传 PDF 简历 + JD 截图，调用 Coze 工作流进行多维度匹配分析，输出匹配分数、技能对比和深度报告 |
| `/chat` | 智能聊天 | 与 AI 求职助手对话，支持简历优化、面试准备、职业规划等快捷问题 |
| `/community` | 避雷社区 | 展示求职经验帖，帮助用户识别面试陷阱和薪资谈判技巧 |
| `/company` | 公司介绍 | 拆解天使轮到上市各融资阶段的利弊，附求职百科 FAQ |
| `/detect` | 僵尸岗探测器 | 输入 Boss直聘岗位链接，通过 ID 指纹算法 + LangChain Agent 推理，识别僵尸岗/KPI 岗 |

## 技术栈

- 后端：Flask、python-dotenv、pdfminer.six、requests
- 前端：Tailwind CSS (CDN)、Remix Icon、marked.js
- AI (简历分析)：Coze API（工作流调用 + 文件上传）
- AI (僵尸岗探测)：LangChain ReAct Agent + 硅基流动 API（OpenAI 兼容格式）
- 特效：WebGL 流体光标（fluid-cursor.js）、OGL 着色器背景、粒子系统、GooeyNav 导航

## 项目结构

```
├── app.py                  # Flask 后端，路由 + Coze API 调用
├── test_coze.py            # Coze 工作流调试脚本（命令行工具）
├── requirements.txt        # Python 依赖
├── .env                    # 环境变量（不提交到版本控制）
├── agent/
│   ├── __init__.py
│   ├── zombie_agent.py     # LangChain ReAct Agent 主逻辑
│   └── tools/
│       └── id_fingerprint.py  # Boss直聘 Job ID 指纹分析工具
├── static/
│   ├── shared.css          # 全局样式（粒子、GooeyNav、MagicBento 等）
│   ├── shared.js           # 共用背景动效 + GooeyNav 逻辑
│   └── fluid-cursor.js     # WebGL 流体光标
└── templates/
    ├── index.html          # 简历匹配分析页
    ├── chat.html           # 智能聊天页
    ├── community.html      # 避雷社区页
    ├── company.html        # 公司融资解读页
    └── detect.html         # 僵尸岗探测器页
```

## 快速开始

### 1. 安装依赖

```bash
pip install -r requirements.txt
```

### 2. 配置环境变量

在项目根目录创建 `.env` 文件：

```env
# Coze（简历分析）
COZE_API_KEY=your_coze_api_key
WORKFLOW_ID=your_workflow_id

# 硅基流动（僵尸岗探测 Agent）
SILICONFLOW_API_KEY=your_siliconflow_api_key
SILICONFLOW_BASE_URL=https://api.siliconflow.cn/v1
SILICONFLOW_MODEL=Qwen/Qwen2.5-72B-Instruct  # 或其他支持的模型
```

### 3. 运行项目

```bash
python app.py
```

访问 `http://localhost:5000`

---

## 模块一：僵尸岗/KPI 岗硬核探测

### 功能描述

在不依赖平台显示日期的前提下，通过 Boss直聘岗位 URL 中的 Job ID 进行时间反推，识别岗位真实性。

### 核心架构

```
用户输入 Boss直聘 Job URL
        ↓
  POST /detect/analyze
        ↓
  LangChain ReAct Agent（硅基流动 LLM）
        ↓
  Tool: ID 指纹分析器（本地计算，无网络）
        ↓
  Agent 综合推理 → 结构化 JSON 输出
        ↓
  前端渲染红/黄/绿风险报告
```

### ID 指纹算法

Boss直聘 Job URL 格式：
```
https://www.zhipin.com/job_detail/{JOB_ID}.html
```

Job ID 为单调递增的雪花 ID，可通过与已知锚点的差值反推发布时间：

```
estimated_days_ago = (LATEST_KNOWN_ID - TARGET_JOB_ID) / DAILY_ID_INCREMENT
```

**风险分级：**

| 估算存续时间 | 风险等级 | 判定 |
|------------|---------|------|
| < 30 天 | 🟢 绿色 | 新鲜岗位，正常投递 |
| 30 ~ 90 天 | 🟡 黄色 | 需关注，建议核实 |
| ≥ 90 天 | 🔴 红色 | 高度疑似僵尸岗/KPI 岗 |

> **标定说明：** `LATEST_KNOWN_ID` 和 `DAILY_ID_INCREMENT` 需通过定期采样校准。
> 在 `agent/tools/id_fingerprint.py` 中维护锚点数据，建议每周更新一次。

### LangChain Agent 设计

使用 **ReAct（Reasoning + Acting）** 模式，Agent 自主决策工具调用顺序并输出推理链。

**LLM 配置（硅基流动，OpenAI 兼容）：**

```python
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    model=os.getenv("SILICONFLOW_MODEL"),
    openai_api_key=os.getenv("SILICONFLOW_API_KEY"),
    openai_api_base=os.getenv("SILICONFLOW_BASE_URL"),
)
```

**Agent 输出格式：**

```json
{
  "risk_level": "red",
  "risk_label": "高风险 · 疑似僵尸岗",
  "job_id": "1234567890",
  "estimated_age_days": 127,
  "id_delta": 2540000,
  "reasoning": "该岗位 ID 距当前最新 ID 差值约 254 万，按日均增量估算已存续约 127 天，超过 90 天红线...",
  "suggestion": "建议谨慎投递。该岗位长期挂载但无近期面经，HR 可能以收集简历为主要目的。"
}
```

### 新增接口

`POST /detect/analyze`，接受 JSON：

```json
{ "url": "https://www.zhipin.com/job_detail/xxxxxxxx.html" }
```

返回上方结构化风险报告。

---

## 简历分析接口

`POST /analyze`，接受 `multipart/form-data`：

| 字段 | 类型 | 说明 |
|------|------|------|
| `resume_file` | PDF 文件 | 求职者简历 |
| `job_JD` | 图片文件 | 职位描述截图 |

返回示例：

```json
{
  "success": true,
  "data": {
    "match_score": 85,
    "is_recommend": true,
    "matched_skills": ["Python", "Flask"],
    "missing_skills": ["Kubernetes"],
    "final_report": "## 综合评估\n..."
  }
}
```

## 调试工具

使用 `test_coze.py` 直接测试 Coze 工作流，无需启动 Web 服务：

```bash
python test_coze.py resume.pdf jd.png
```

## 注意事项

- 文件上传大小限制为 16 MB
- Coze API 请求超时设置：文件上传 60s，工作流调用 120s
- 临时文件在请求结束后自动清理
- 前端依赖 CDN 资源，需要网络连接
- ID 指纹算法的锚点数据需定期手动校准（见 `agent/tools/id_fingerprint.py`）
