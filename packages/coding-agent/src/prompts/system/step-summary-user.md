{% if request %}
Request: {{ request }}
{% endif %}
{% if earlier %}
Earlier steps: {{ earlier | join("; ") }}
{% endif %}
{% if thinking %}
Thinking: {{ thinking }}
{% endif %}
{% if said %}
Said: {{ said }}
{% endif %}
{% for call in calls %}
Call {{ call.n }}: {{ call.name }}{% if call.intent %} ({{ call.intent }}){% endif %} {{ call.args }}
{% if call.missing %}
Result {{ call.n }}: (none)
{% else %}
Result {{ call.n }}{{ " (error)" if call.isError }}: {{ call.result or "(empty)" }}
{% endif %}
{% endfor %}
