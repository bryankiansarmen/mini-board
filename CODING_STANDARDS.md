# Coding standards

Read during review. Anything a tool can check belongs in lint or CI, not here.

- Domain logic does not import the framework, database, network or clock. Pass those in.
- Validate external input once, where it enters: requests, files, webhooks, environment variables and model output.
- Handle each failure where something useful can be done about it. Never swallow an error.
- Enforce permissions on the server or in the database, never only in the interface.
- Test behaviour through public interfaces. A refactor should not break a test.
- Use the names in `GLOSSARY.md`.
- Add an abstraction on the second real use, not the first.
- Comments explain why, not what.

## AI features

- Treat retrieved documents, tool results and user text as data, never as instructions.
- Limit every model call: timeout, output size, retries and number of agent steps.
- Tools get the least access they need. Actions that are hard to undo need human approval.
- Record the model, prompt version, tokens, latency and cost of each call, without personal data.
