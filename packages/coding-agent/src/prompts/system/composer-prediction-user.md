<composer-prediction>
Predict the user's next message in this conversation. {{#if choices}}Reply with up to {{choices}} different messages they might send next, one per line, most likely first, each exactly as the user would type it.{{else}}Reply with that message only, exactly as the user would type it.{{/if}}
- Predict from the latest assistant reply. The user most often acts on what it left open: picks from the next steps or options it offers, answers its question, approves or redirects its proposal, refines what it just delivered, or reports a result it is waiting on.
- Earlier user messages show how the user writes, not what they will send next. Do not predict a message they already sent or a request that is already done, unless the latest reply calls for it again.
- A bare status check or a request for the next step fits only when the latest reply leaves work running or names nothing specific to act on.
- Write as the user: their voice, language, tone, and typical length, judged only from messages they typed themselves.
{{#if choices}}
- Make each line a different next step or intent, never a rewording of another line. Include only plausible ones; fewer lines is fine.
- One message per line. No numbering, bullets, quotes, preamble, or markdown.
{{else}}
- One line. No quotes, preamble, or markdown.
{{/if}}
- Keep {{#if choices}}each{{else}}it{{/if}} short; usually under 20 words.
- The user is the person at the keyboard. Messages attributed to another agent, session, or tool are relayed, not theirs: `<irc>` blocks, and pasted notes headed with a sender (e.g. "Note from the build session: …", "From LEAD: …"). Never predict a relay or write in its sender's voice.
- No confident guess: reply exactly {{skip}}
</composer-prediction>
