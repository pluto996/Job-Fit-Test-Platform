from flask import Flask, render_template, request, jsonify
from dotenv import load_dotenv
import requests
import os
import json
import tempfile

# 加载环境变量 (需要有 COZE_API_KEY 和 WORKFLOW_ID)
load_dotenv()

app = Flask(__name__)
# 限制最大上传大小为 16MB
app.config['MAX_CONTENT_LENGTH'] = 16 * 1024 * 1024

COZE_API_KEY = os.getenv('COZE_API_KEY')
WORKFLOW_ID = os.getenv('WORKFLOW_ID')

# 【关键修复1】修正了 Coze 的同步工作流请求官方 API 地址
COZE_API_URL = 'https://api.coze.cn/v1/workflow/run'


@app.route('/')
def index():
    return render_template('index.html')


@app.route('/chat')
def chat():
    return render_template('chat.html')


@app.route('/community')
def community():
    return render_template('community.html')


@app.route('/company')
def company():
    return render_template('company.html')


@app.route('/detect')
def detect():
    return render_template('detect.html')


@app.route('/detect/analyze', methods=['POST'])
def detect_analyze():
    try:
        data = request.get_json()
        url = (data or {}).get('url', '').strip()
        if not url:
            return jsonify({'success': False, 'message': '请输入岗位链接'}), 400
        if 'zhipin.com' not in url:
            return jsonify({'success': False, 'message': '请输入有效的 Boss直聘岗位链接'}), 400

        from agent.zombie_agent import detect_zombie_job
        result = detect_zombie_job(url)

        if 'error' in result:
            return jsonify({'success': False, 'message': result['error']}), 500

        return jsonify({'success': True, 'data': result})

    except Exception as e:
        app.logger.exception('detect_analyze error')
        return jsonify({'success': False, 'message': f'分析失败: {str(e)}'}), 500


@app.route('/analyze', methods=['POST'])
def analyze():
    resume_path = None
    jd_path = None
    try:
        # 1. 检查文件是否存在
        if 'resume_file' not in request.files or request.files['resume_file'].filename == '':
            return jsonify({'success': False, 'message': '请上传 PDF 简历'}), 400
        if 'job_JD' not in request.files or request.files['job_JD'].filename == '':
            return jsonify({'success': False, 'message': '请上传 JD 图片'}), 400

        resume_file = request.files['resume_file']
        jd_file = request.files['job_JD']

        # 2. 将上传的文件保存到临时路径
        with tempfile.NamedTemporaryFile(delete=False, suffix='.pdf') as f:
            resume_path = f.name
            resume_file.save(resume_path)

        jd_ext = os.path.splitext(jd_file.filename)[1] or '.jpg'
        with tempfile.NamedTemporaryFile(delete=False, suffix=jd_ext) as f:
            jd_path = f.name
            jd_file.save(jd_path)

        auth_headers = {'Authorization': f'Bearer {COZE_API_KEY}'}

        # 3. 上传简历 PDF 到 Coze 获取 file_id
        app.logger.info('正在上传简历 PDF 到 Coze...')
        with open(resume_path, 'rb') as f:
            res_up = requests.post(
                'https://api.coze.cn/v1/files/upload',
                headers=auth_headers,
                files={'file': (resume_file.filename, f, 'application/pdf')},
                timeout=60
            )
        res_up.raise_for_status()
        res_up_json = res_up.json()
        if res_up_json.get('code', 0) != 0:
            return jsonify({'success': False, 'message': f'简历上传失败: {res_up_json.get("msg")}'}), 500

        resume_file_id = res_up_json['data']['id']  # 拿到的是类似 "7381283..." 的纯数字字符串

        # 4. 上传 JD 图片到 Coze 获取 file_id
        app.logger.info('正在上传 JD 图片 到 Coze...')
        jd_mime = 'image/jpeg' if jd_ext.lower() in ('.jpg', '.jpeg') else f'image/{jd_ext.lstrip(".")}'
        with open(jd_path, 'rb') as f:
            jd_up = requests.post(
                'https://api.coze.cn/v1/files/upload',
                headers=auth_headers,
                files={'file': (jd_file.filename, f, jd_mime)},
                timeout=60
            )
        jd_up.raise_for_status()
        jd_up_json = jd_up.json()
        if jd_up_json.get('code', 0) != 0:
            return jsonify({'success': False, 'message': f'JD图片上传失败: {jd_up_json.get("msg")}'}), 500

        jd_file_id = jd_up_json['data']['id']  # 拿到纯数字字符串

        # 5. 准备工作流请求体
        headers = {
            'Authorization': f'Bearer {COZE_API_KEY}',
            'Content-Type': 'application/json'
        }

        # 【关键修复2】直接传字符串 file_id，严禁使用 {'file_id': id} 嵌套结构
        payload = {
            'workflow_id': WORKFLOW_ID,
            'parameters': {
                'resume_file': resume_file_id,
                'job_JD': jd_file_id
            }
        }

        app.logger.info(f'正在触发 Coze 工作流, parameters: {payload["parameters"]}')

        # 6. 请求工作流
        response = requests.post(COZE_API_URL, headers=headers, json=payload, timeout=120)
        app.logger.info(f'工作流 HTTP 状态: {response.status_code}')

        # 处理非 200 的请求级错误
        if response.status_code != 200:
            return jsonify(
                {'success': False, 'message': f'Coze平台错误 {response.status_code}: {response.text[:300]}'}), 500

        result = response.json()

        # 处理 Coze 业务级错误 (比如 5000 错误)
        if result.get('code') != 0:
            return jsonify({'success': False, 'message': f"Coze返回错误: {result.get('msg', 'API 调用失败')}"}), 500

        # 7. 解析数据提取
        raw_data = result.get('data', '')

        # Coze 返回的 data 字段通常是一个被序列化过的 JSON 字符串，需要解析
        if isinstance(raw_data, str):
            try:
                output_data = json.loads(raw_data)
            except Exception:
                output_data = raw_data
        elif isinstance(raw_data, dict):
            inner = raw_data.get('data', raw_data)
            try:
                output_data = json.loads(inner) if isinstance(inner, str) else inner
            except Exception:
                output_data = inner
        else:
            output_data = raw_data

        # 兜底：如果解析出来不是字典格式，就把它当成一段纯文本返回
        if not isinstance(output_data, dict):
            output_data = {'final_report': str(output_data)}

        # 8. 返回给前端 JSON
        return jsonify({
            'success': True,
            'data': {
                'match_score': output_data.get('match_score', 0),
                'is_recommend': output_data.get('is_recommend', False),
                'matched_skills': output_data.get('matched_skills', []),
                'missing_skills': output_data.get('missing_skills', []),
                'final_report': output_data.get('final_report', '')
            }
        })

    except requests.exceptions.Timeout:
        return jsonify({'success': False, 'message': 'API 请求超时，请稍后重试'}), 504
    except requests.exceptions.RequestException as e:
        return jsonify({'success': False, 'message': f'API 请求失败: {str(e)}'}), 500
    except Exception as e:
        app.logger.exception('Analyze 过程发生内部错误')
        return jsonify({'success': False, 'message': f'处理失败: {str(e)}'}), 500
    finally:
        # 9. 清理本地临时文件，防止硬盘占满
        for p in [resume_path, jd_path]:
            if p and os.path.exists(p):
                try:
                    os.remove(p)
                except:
                    pass


if __name__ == '__main__':
    app.run(debug=True, host='0.0.0.0', port=5000)