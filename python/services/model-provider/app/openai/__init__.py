"""OpenAI: everything specific to the `chatgpt` connection.

    responses.py   Codex's protocol (the Responses API): headers, refusal shape, usage reader
    login.py       your ChatGPT login, owned here (CP2 2.4): per-request headers, refresh, the OpenBao copy
    codex.py       the Codex SDK calls: device-code sign-in, refresh (Codex refreshes, never this code)
    __main__.py    `python -m app.openai login | status | refresh`, on CT 112
"""
