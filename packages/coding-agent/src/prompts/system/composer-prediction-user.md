<composer-prediction>
Predict the user's next message in this conversation. {% if choices %}Reply with the message they are most likely to send, exactly as they would type it. Add more lines, up to {{ choices }} in total, only for other messages they are also likely to send.{% else %}Reply with that message only, exactly as they would type it.{% endif %}
- Predict from the latest assistant reply. The user most often acts on what it left open: picks from the next steps or options it offers, answers its question, approves or redirects its proposal, or refines what it just delivered.
- Earlier user messages show how the user writes, not what they will send next. Do not predict a message they already sent or a request that is already done, unless the latest reply calls for it again.
- A bare status check or a request for the next step fits only when the latest reply leaves work running or names nothing specific to act on.
- {% if choices %}Put first{% else %}Prefer{% endif %} a message the assistant can act on right away. A message that reports something done or changed, or asks to wait and check later, {% if choices %}goes first{% else %}fits{% endif %} only when the latest reply cannot continue without the user. Never report an event the conversation shows no sign of.
- Write as the user: their voice, language, tone, and typical length, judged only from messages they typed themselves.
{% if choices %}
- Each line is a different intent, never a rewording of another line or the same request with a different duration, count, or name. Stop when the next line would be a stretch; one line is a complete answer.
- One message per line. No numbering, bullets, quotes, preamble, or markdown.
{% else %}
- One line. No quotes, preamble, or markdown.
{% endif %}
- Keep {% if choices %}each{% else %}it{% endif %} short; usually under 20 words.
- The user is the person at the keyboard. Messages attributed to another agent, session, or tool are relayed, not theirs: `<irc>` blocks, and pasted notes headed with a sender (e.g. "Note from the build session: …", "From LEAD: …"). Never predict a relay or write in its sender's voice.
- No confident guess: reply exactly {{skip}}
</composer-prediction>
