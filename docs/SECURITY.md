# Security

## Reporting a problem

Please use **Security > Report a vulnerability** on GitHub. Do not open a public issue for a security problem.

## Threats and protections

| Threat | Protection | Test |
|---|---|---|
| Reading files outside `--root` (`../`, absolute paths, null bytes, look-alike folder names, symlinks) | The path is checked as text, then again after resolving symlinks. Datasets offered as resources go through the same check. | `sandbox-registry.test.ts`, `input-limits.test.ts` |
| Very large files or inputs | 5 MB per file and per HTTP request; 10,000 entries per list; 20,000 characters per text | `sandbox-registry.test.ts`, `http.test.ts` |
| Simulations that never end | At most 100,000 trials and 1,000 periods | `input-limits.test.ts` |
| Running commands or sending data out | Tools, sandbox and registry may not import process or network modules, checked by a test | `sandbox-registry.test.ts` |
| A web page calling the local HTTP server | Listens on `127.0.0.1` only; foreign `Host` and `Origin` headers get 403 | `http.test.ts` |
| Errors that reveal internals | Errors use fixed texts without stack traces | `messages.test.ts`, `stdio.test.ts` |

## Known limits

- HTTP mode has no login. Any program running on the same machine can call it. Use stdio when that matters.
- Every `.csv` and `.json` file directly in `--root` and its `data` subfolder is offered to the assistant. Use a dedicated folder without private files.
- Text inside your data files reaches the assistant. Treat files from people you do not trust with the same care as any other prompt content.
- There is a tiny gap between checking a file and reading it. Someone who can already change files in `--root` could use it.
