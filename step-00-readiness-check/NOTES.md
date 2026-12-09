# Step 00: Readiness Check

Live URL: not applicable (no server in this step)

## Tool versions (local machine)
- Node.js: v26.3.1
- npm: present (PowerShell execution policy requires `npm.cmd` on this machine)
- git: present
- Wrangler: 4.172.1

## Seven checks

| Check | Passed? | What I read |
|-------|---------|-------------|
| 1. Git and GitHub | Yes | Already knew. Forked and cloned with GitHub Desktop. Will commit, tag and push myself. |
| 2. The terminal | Yes | Already knew. Set and read `$env:STOCKROOM_ENV`. Confirmed a new terminal window does not keep it. |
| 3. Reading TypeScript | Yes | Already knew. Answered the three questions on the checkStock function correctly. |
| 4. HTTP, JSON and APIs | Yes | Already knew. Ran `curl.exe -i` and identified status 200, content-type application/json, and default_branch main. |
| 5. SQL basics | Yes | Already knew. Predicted the JOIN + GROUP BY result correctly. |
| 6. Keeping secrets safe | Yes | Already knew. .dev.vars is gitignored. Production secrets use `wrangler secret put`. Rotate first if a key is leaked. |
| 7. Working with Claude in a Claude project | Yes | Set up a Claude project with the never-commit instruction. Started a thread, reviewed the plan before approving commands, and confirmed no unauthorized commits. |

## Reflections
- Learned: The bootcamp expects a local-first workflow where the agent proposes a plan and the human reviews every change before any commit.
- Hard / problem solved: Free plan project size limits made full folder attachment awkward; used the official Desktop Code tab fallback and confirmed the plan-first, never-commit flow.
- Next self-directed learning: Build and deploy the first remote MCP server in Step 01.