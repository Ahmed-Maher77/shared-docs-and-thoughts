
> **In short:** the database migration image is blocking the deployment. Once we fix it and the settings are confirmed, the app and the agent can be deployed. Connecting them to each other comes later.

**Checked:** 24 December 2026, branch `feature/agentic-solution-v2`

| Step | Status |
|---|---|
| Build the images | ✅ Done |
| Renew the certificate | ✅ Done |
| Update the database | ❌ **Blocked** |
| Start the app and the agent | ⏳ Waiting for the database step |
| Connect the app and the agent | 🔜 Later, needs new code |

## Contents

- [A. Dev team: fix now](#a-dev-team-fix-now)
- [B. DevOps: please confirm](#b-devops-please-confirm)
- [C. After this deployment](#c-after-this-deployment)

---

## A. Dev team: fix now

### Fix the migration image (the blocker)

**File:** `synthplus-app/Dockerfile.migrations`

There are two problems:

| Problem | Fix |
|---|---|
| The image runs its command with a shell, but it has no shell. | Use the same Atlas version, packaged with a shell. |
| DevOps reports that Atlas community can't read our `atlas.hcl` file. | Pass the database address and the migrations folder in the command. |

**Change 1: replace the first line**

```diff
- FROM arigaio/atlas:1.2.0-community@sha256:0527e6aaaf8078ca3398cac75209f8f43a13e96bc15b3dfdeffe7cef5451c96e
+ FROM arigaio/atlas:1.2.0-community-alpine@sha256:424b2f7ccd42f3b4addb30f6e37a188a4325d4829fc8961951d02d342c9c6abb
```

**Change 2: delete this line**

```diff
- COPY atlas.hcl ./
```

Delete only the line. Keep the `atlas.hcl` file, because developers use it on their own machines.

**Change 3: replace the last line**

Old:

```dockerfile
CMD ["sh", "-c", "/atlas migrate apply --env qa && echo 'Database migrations completed successfully'"]
```

New (keep the line breaks):

```dockerfile
CMD enc() { printf %s "$1" | od -An -v -tx1 | tr -d ' \n' | sed 's/../%&/g'; }; \
    /atlas migrate apply \
      --dir "file://atlas/migrations" \
      --url "postgres://$(enc "$DATABASE_USER"):$(enc "$DATABASE_PASSWORD")@$DATABASE_HOST:$DATABASE_PORT/$DATABASE_NAME?sslmode=require&search_path=public" \
    && echo 'Database migrations completed successfully'
```

The `enc` part converts special characters in the username and password, so they don't break the address => but if they don't contain any of those special characters we can remove that part from the command

> ⚠️ **Not tested yet with the real image.** Run it on an empty database first.

---

## B. DevOps: please confirm

- [ ] **Baseline:** which version was recorded on the dev database? It tells Atlas which changes are already applied.
- [ ] **Database address:** do the app and the migration image point to the dev database, not the old QA one?
- [ ] **Agent start mode:** does the agent start in HTTP mode? The image starts gRPC by default.

  | Setting | Value |
  |---|---|
  | Command | `python -m adapters.http.serve` |
  | Health check | `python -m adapters.http.health` |
  | Port | `8080` |

- [ ] **Certificate:** is the renewed certificate attached to the app's load balancer? Open the app's address in a browser and check the new expiry date.
- [ ] **Branches:** does the `quality` branch still deploy to QA Service? If so, it could overwrite the new version.
- [ ] **`IAMP_TOOL_HOST_URL`:** please leave it unset for now. The app doesn't serve that address yet, so the agent would fail to start.
```
## Explanation:
Why would the agent fail to start?
If the agent has the number, it calls it as soon as it starts, to ask "which tools do you have?"
| Setting | What the agent does | Result |
|-----------------------|-------------------------------------------|-------------------------|
| Set now               | Calls the app and gets no valid answer    | Stops with an error ❌ |
| Unset (not added)     | Doesn't call anyone                       | Starts normally ✅     |
```
- [ ] **Settings:** does Terraform have everything in the table below?

| Used by | Settings |
|---|---|
| App and migration image | `DATABASE_HOST`<br>`DATABASE_PORT`<br>`DATABASE_NAME`<br>`DATABASE_USER`<br>`DATABASE_PASSWORD` |
| App: sign-in | `AZURE_AD_CLIENT_ID`<br>`AZURE_AD_CLIENT_SECRET`<br>`AZURE_AD_TENANT_ID`<br>`NEXTAUTH_SECRET`<br>`NEXTAUTH_URL` |
| App: ChemAxon | `CHEMAXON_BASE_URL`<br>`CHEMAXON_PRODUCT_TABLE_NAME`<br>`CHEMAXON_BATCH_SIZE` |
| App: AI features, if used | `LLM_PROVIDER` and that provider's key |
| Agent | `IAMP_HTTP_TLS_CERT`<br>`IAMP_HTTP_TLS_KEY`<br>`IAMP_HTTP_TOKENS` |

---

## C. After this deployment

### 1. Connect the app and the agent with Entra ID

The emails only mention shared tokens, and nothing in them says the Entra ID registrations exist. The plan is to use Entra ID in both directions, once DevOps confirms it.

- [ ] **DevOps:** confirm that Entra ID works with the AWS setup. The app and the agent both need outbound internet access to `login.microsoftonline.com`.
- [ ] **IT:** create the two registrations below. An Entra ID administrator then gives each one the other's role.
- [ ] **IT and DevOps:** save both client secrets in AWS Secrets Manager, and name one person who renews them.
- [ ] **Dev team:** build the Entra ID part in the app and in the agent.
- [ ] **DevOps:** add the settings below in Terraform.

| Registration | Role it defines | Who needs that role |
|---|---|---|
| `synthplus-app` | `AgentTools.Call` | The agent, to call the app |
| `chemsynth-agent` | `Runs.Manage` | The app, to call the agent |

These are separate from the app's user sign-in settings (`AZURE_AD_...`).

| Used by | Purpose | Settings |
|---|---|---|
| App (planned names) | Sign in to call the agent | `AGENT_ENTRA_TENANT`<br>`AGENT_ENTRA_CLIENT_ID`<br>`AGENT_ENTRA_CLIENT_SECRET`<br>`AGENT_ENTRA_SCOPE` |
| App (planned names) | Check calls from the agent | `AGENT_TOOLS_ENTRA_AUDIENCE`<br>`AGENT_TOOLS_ENTRA_ROLE`<br>`AGENT_TOOLS_ENTRA_CALLERS` |
| Agent | Check calls from the app | `IAMP_HTTP_ENTRA_TENANT`<br>`IAMP_HTTP_ENTRA_AUDIENCE`<br>`IAMP_HTTP_ENTRA_ROLE`<br>`IAMP_HTTP_ENTRA_CALLERS` |
| Agent | Sign in to call the app | `IAMP_TOOL_HOST_ENTRA_TENANT`<br>`IAMP_TOOL_HOST_ENTRA_CLIENT_ID`<br>`IAMP_TOOL_HOST_ENTRA_SCOPE`<br>`IAMP_TOOL_HOST_ENTRA_CLIENT_SECRET` |

> ⚠️ Keep `IAMP_HTTP_TOKENS` for the first deployment, because the agent can't start without it today. Remove it when the `IAMP_HTTP_ENTRA_...` settings are added: the agent won't start with both.

With Entra ID, `AGENT_TOKEN` and `IAMP_TOOL_HOST_TOKEN` are not needed.

### 2. Use the `agent` database

The database exists, but the agent still keeps its data in memory. **The order matters:**

1. **Dev team:** add `--extra postgres` to both `uv sync` commands in `synthplus-agent/Dockerfile`, then build the new image.
2. **Dev team and DevOps:** create the agent's tables once, using a database admin user.
3. **DevOps:** add these settings in Terraform.

| Setting | Value |
|---|---|
| `CHEMSYNTH_AGENT_PG_DSN` | `postgresql://<user>:<password>@<host>:5432/agent?sslmode=require` (keep it in AWS Secrets Manager) |
| `CHEMSYNTH_AGENT_ARTIFACTS` | `postgres` |
| `CHEMSYNTH_AGENT_LEDGER` | `postgres` |
| `CHEMSYNTH_AGENT_SPEND` | `postgres` |

> ⚠️ If step 3 is done before step 1, the agent won't start.

DevOps should also confirm that the agent can reach the database, and that it has its own user with access only to the `agent` database.
