"""The insecure shared-password stdlib server has been retired.

Use the single maintained backend instead:
  .venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 8796 --no-proxy-headers
See backend/README.md for data and HTTPS cookie configuration.
"""
if __name__ == '__main__':
    raise SystemExit('旧标准库后端已停用，请按 backend/README.md 启动 FastAPI 统一后端。')
