"""
Coze 工作流调试脚本
用法: python test_coze.py <简历PDF路径> <JD图片路径>
例如: python test_coze.py resume.pdf jd.png
"""
import sys
import json
import requests
from dotenv import load_dotenv
import os

load_dotenv()

API_KEY     = os.getenv('COZE_API_KEY')
WORKFLOW_ID = os.getenv('WORKFLOW_ID')
BASE        = 'https://api.coze.cn'

headers_auth = {'Authorization': f'Bearer {API_KEY}'}

def upload_file(path, mime):
    print(f'\n[1] 上传文件: {path} ({mime})')
    with open(path, 'rb') as f:
        r = requests.post(
            f'{BASE}/v1/files/upload',
            headers=headers_auth,
            files={'file': (os.path.basename(path), f, mime)},
            timeout=60
        )
    print(f'    状态码: {r.status_code}')
    print(f'    响应:   {r.text}')
    r.raise_for_status()
    data = r.json()
    if data.get('code', 0) != 0:
        raise Exception(f'上传失败: {data}')
    file_id = data['data']['id']
    print(f'    file_id: {file_id}')
    return file_id

def run_workflow(resume_id, jd_id):
    print(f'\n[2] 调用工作流')
    payload = {
        'workflow_id': WORKFLOW_ID,
        'parameters': {
            'resume_file': {'file_id': resume_id},
            'job_JD':      {'file_id': jd_id}
        }
    }
    print(f'    payload: {json.dumps(payload, ensure_ascii=False)}')
    r = requests.post(
        f'{BASE}/v1/workflows/runs',
        headers={**headers_auth, 'Content-Type': 'application/json'},
        json=payload,
        timeout=120
    )
    print(f'    状态码: {r.status_code}')
    print(f'    响应:   {r.text}')
    return r

if __name__ == '__main__':
    if len(sys.argv) < 3:
        print('用法: python test_coze.py <PDF简历> <JD图片>')
        sys.exit(1)

    resume_path = sys.argv[1]
    jd_path     = sys.argv[2]

    jd_ext  = os.path.splitext(jd_path)[1].lower()
    jd_mime = 'image/jpeg' if jd_ext in ('.jpg', '.jpeg') else f'image/{jd_ext.lstrip(".")}'

    print(f'API_KEY     = {API_KEY[:20]}...')
    print(f'WORKFLOW_ID = {WORKFLOW_ID}')

    resume_id = upload_file(resume_path, 'application/pdf')
    jd_id     = upload_file(jd_path, jd_mime)
    run_workflow(resume_id, jd_id)
