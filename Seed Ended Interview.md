# Seed an ended in-app interview

[`seed-ended-interview.ts`](seed-ended-interview.ts) lets you test the SME fact sign-off (AB#9433) without doing an in-app interview. It adds a finished interview with sample facts to one request, without calling OpenAI.

## Setup

- Check out `feature/9433-sme-fact-approval` in `sme_agent`. It won't get you to the fact review on other branches.
- Run `pnpm install` and `pnpm db:generate`, and apply the migrations to your database.
- Use your own local Postgres, not in-memory mode. The script has no safety check and writes straight to whatever database you point it at, so don't use a shared environment unless the team has agreed.

## The request needs

- a brief
- an assigned SME user
- to be at the `capture` step
- no existing interview, because the script stops if it finds one. Use a new request for each run.

## Run it (Git Bash, from the `sme_agent` root)

Copy the script to `scripts/tmp-seed-ended-interview.ts`, then run:

```bash
DATABASE_URL="<your local db url>" pnpm exec tsx scripts/tmp-seed-ended-interview.ts <requestId>
rm scripts/tmp-seed-ended-interview.ts
```

`<requestId>` is the request's UUID from the `requests` table. When it works, the script prints the session ID, the turn count and the number of facts per discussion point.

## Then test

1. Open the request and press Submit on the ended interview.
2. Sign in as the assigned SME or an Admin, and open **Review facts** from the SME Review board.
3. Edit the facts and approve them. Approving generates the article, which needs a working AI model configured.
4. Check that the article reaches the Content Manager's content review.
