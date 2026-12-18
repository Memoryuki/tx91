# -*- coding: utf-8 -*-
"""
通过本地 RikkaHub ComfyUI MCP 服务批量生成广告图。
MCP: http://127.0.0.1:8000/mcp （Streamable HTTP，JSON-RPC 2.0）
生成结果保存到 assets/ads/ 下，供网页广告位使用。
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request

MCP = "http://127.0.0.1:8000/mcp"
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "ads")
os.makedirs(OUT_DIR, exist_ok=True)

# 广告图规格（Anima 只吃英文 Danbooru 标签；artist 由 MCP 默认 fat_goose）
ADS = [
    ("banner", 1216, 832, 777001,
     "casino, chandelier, playing cards, poker chips, roulette, golden light, red carpet, luxurious, night, wide shot, no humans, masterpiece, best quality"),
    ("xinpujing", 832, 1216, 777002,
     "1girl, casino dealer, elegant uniform, black and red dress, holding playing cards, smile, casino background, golden lights, upper body, masterpiece, best quality"),
    ("dating", 832, 1216, 777003,
     "1girl, smartphone, holding phone, heart, speech bubble, pink background, smile, portrait, masterpiece, best quality"),
    ("qipai", 1024, 1024, 777004,
     "mahjong tiles, playing cards, poker chips, gold coins, green felt table, festive red background, no humans, masterpiece, best quality"),
    ("chuanqi", 1024, 1024, 777005,
     "1boy, armor, warrior, greatsword, battlefield, dramatic sky, splash art, masterpiece, best quality"),
    ("float", 832, 1216, 777006,
     "1girl, qipao, red dress, gold embroidery, holding fan, casino neon lights, portrait, elegant, masterpiece, best quality"),
    ("roulette", 1024, 1024, 777007,
     "roulette, close-up, casino chips, red and gold lighting, no humans, masterpiece, best quality"),
    ("dice", 1024, 1024, 777008,
     "dice, playing cards, neon light, dark red background, golden particles, no humans, masterpiece, best quality"),
    ("live", 832, 1216, 777009,
     "1girl, casino dealer, live streaming studio, multiple monitors and cameras, professional headset, video studio background, pointing at camera, anime style, masterpiece, best quality"),
    ("dealer", 832, 1216, 777010,
     "1girl, casino dealer, blonde hair, elegant black and red uniform, holding playing cards, gentle smile, close-up portrait, golden casino background, masterpiece, best quality"),
]


def rpc(method, params=None, session=None, notification=False):
    payload = {"jsonrpc": "2.0", "method": method}
    if params is not None:
        payload["params"] = params
    if not notification:
        payload["id"] = 1
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(MCP, data=data, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "application/json, text/event-stream")
    if session:
        req.add_header("Mcp-Session-Id", session)
    with urllib.request.urlopen(req, timeout=600) as resp:
        sid = resp.headers.get("Mcp-Session-Id")
        body = resp.read().decode("utf-8")
    if not body.strip():
        return None, sid
    msg = None
    if body.lstrip().startswith("data:") or body.lstrip().startswith("event:"):
        # SSE：扫描所有 data: 行，最后一条有效 JSON 为准
        for line in body.splitlines():
            line = line.strip()
            if line.startswith("data:"):
                chunk = line[5:].strip()
                if chunk and chunk != "[DONE]":
                    try:
                        msg = json.loads(chunk)
                    except ValueError:
                        pass
    else:
        msg = json.loads(body)
    return msg, sid


def main():
    # 1. initialize
    init, session = rpc("initialize", {
        "protocolVersion": "2025-03-26",
        "capabilities": {},
        "clientInfo": {"name": "xzsite-adgen", "version": "1.0"},
    })
    print("initialize:", init.get("result", {}).get("serverInfo", {}))
    rpc("notifications/initialized", notification=True, session=session)

    # 2. 状态检查
    st, _ = rpc("tools/call", {
        "name": "comfyui_status", "arguments": {},
    }, session=session)
    status_text = st.get("result", {}).get("content", [{}])[0].get("text", "unknown")
    print("comfyui_status:", status_text)
    if "unavailable" in status_text:
        print("ComfyUI 未运行！请先双击 F:\\AI\\ComfyUI\\start_comfyui.bat")
        sys.exit(2)

    # 3. 逐个生成（命令行可指定名字只生成部分，如：python gen_ads_mcp.py live dealer）
    only = set(sys.argv[1:])
    tasks = [(i, s) for i, s in enumerate(ADS, 1) if not only or s[0] in only]
    for idx, (name, width, height, seed, prompt) in tasks:
        out_path = os.path.join(OUT_DIR, name + ".png")
        print("[%d/%d] 生成 %s (%dx%d)..." % (idx, len(ADS), name, width, height), flush=True)
        resp, _ = rpc("tools/call", {
            "name": "generate_image",
            "arguments": {"prompt": prompt, "width": width, "height": height, "seed": seed},
        }, session=session)
        if "error" in resp:
            print("  MCP 错误：", resp["error"])
            continue
        content = resp.get("result", {}).get("content", [])
        img = None
        for item in content:
            if item.get("type") == "image":
                img = item.get("data", "")
        if not img:
            print("  未返回图片：", str(content)[:200])
            continue
        with open(out_path, "wb") as f:
            f.write(base64.b64decode(img))
        print("  已保存 %s (%d 字节)" % (out_path, os.path.getsize(out_path)), flush=True)

    print("全部完成。输出目录：", OUT_DIR)


if __name__ == "__main__":
    main()
