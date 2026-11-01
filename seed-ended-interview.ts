// Test-only: writes a finished (ended, not submitted) in-app interview for one
// request, shaped exactly like the dynamic conductor output, so testing can
// start after the interview without calling OpenAI.
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import {
  interviewPlanSchema,
  planFromBrief,
  understandingModelSchema,
} from "@/lib/in-app-interview/conductor/model";
import {
  IN_APP_INTERVIEW_PROVIDER,
  IN_APP_INTERVIEW_VERSION,
} from "@/lib/voice/interview-voice-config";

const requestId = process.argv[2];
if (!requestId) throw new Error("usage: seed-ended-interview <requestId>");

// Answers per discussion point, in plan order; each answer yields its facts.
const SCRIPT: { answer: string; facts: string[] }[] = [
  {
    answer:
      "The biggest value I have seen is in customer support. At a telecom client we put an AI assistant in front of the support agents, and average handling time dropped from about 9 minutes to 6 minutes within three months. In accounts payable, document extraction processed about 80 percent of supplier invoices without a human touching them.",
    facts: [
      "At a telecom client, an AI assistant for support agents cut average handling time from about 9 minutes to 6 minutes within three months.",
      "Support agents used the assistant to summarise ticket history and draft the first reply.",
      "In accounts payable, AI document extraction processed about 80 percent of supplier invoices with no human touch; the rest went to a review queue.",
    ],
  },
  {
    answer:
      "The main blocker is data spread across many systems with no owner, so the model gets no clean context. Security and legal reviews of AI vendors take two to three months. And teams often buy a platform first and look for a use case later, so after six months nobody can show a number the CFO cares about.",
    facts: [
      "The main blocker to enterprise AI adoption is data spread across many systems with no clear owner.",
      "Security and legal reviews of an AI vendor that processes customer data typically take two to three months.",
      "Teams that buy a platform before choosing a business problem usually cannot show a CFO-level result after six months.",
    ],
  },
  {
    answer:
      "Leaders should pick two or three use cases with a clear metric and give each a business owner, not an IT owner. They should set up a small governance group that approves data access and vendors in weeks. Then run a four to six week pilot with a control group and stop it if the metric does not move by at least 15 percent.",
    facts: [
      "Leaders should start with two or three use cases, each with a clear metric and a business owner rather than an IT owner.",
      "A small governance group should approve data access and AI vendors in weeks, not months.",
      "Each use case should run a four to six week pilot against a control group and stop if the metric moves less than 15 percent.",
    ],
  },
];
const EXTRA = {
  answer:
    "One more thing: train the people who use the tool, not only the engineers. A two-hour hands-on session per team did more for adoption than any dashboard.",
  fact: "A two-hour hands-on session per user team did more for AI adoption than dashboards.",
};

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  
  const request = await prisma.request.findUniqueOrThrow({
    where: { id: requestId },
    include: {
      briefs: {
        orderBy: { version: "desc" },
        take: 1,
        include: { questions: { orderBy: { sequence: "asc" } } },
      },
      candidateSmes: true,
    },
  });
  const brief = request.briefs[0];
  if (!brief) throw new Error("request has no brief");
  const smeUserId = request.candidateSmes.find((c) => c.smeUserId)?.smeUserId;
  if (!smeUserId) throw new Error("request has no assigned SME user");
  if (await prisma.interviewSession.findUnique({ where: { requestId } })) {
    throw new Error("an interview session already exists for this request");
  }
  
  const plan = interviewPlanSchema.parse(
    planFromBrief({
      title: request.title,
      questions: brief.questions.map((q) => ({
        id: q.id,
        sequence: q.sequence,
        text: q.text,
        priority: q.priority as "must" | "should" | "nice",
      })),
    }),
  );
  
  const sessionId = randomUUID();
  const start = Date.now() - 20 * 60_000;
  type Turn = { id: string; role: "agent" | "sme"; move: string | null; text: string };
  const turns: Turn[] = [];
  const facts: { text: string; turnIds: string[]; objectiveId: string | null }[] = [];
  const agent = (move: string, text: string) =>
    turns.push({ id: randomUUID(), role: "agent", move, text });
  const sme = (text: string) => {
    const id = randomUUID();
    turns.push({ id, role: "sme", move: null, text });
    return id;
  };
  
  agent("greeting", `Thanks for making time. Let's talk about ${request.title}. ${plan.objectives[0]!.openers[0] ?? ""}`.trim());
  plan.objectives.forEach((objective, index) => {
    const part = SCRIPT[index % SCRIPT.length]!;
    if (index > 0) agent("bridge", objective.openers[0] ?? objective.statement);
    const turnId = sme(part.answer);
    for (const text of part.facts) facts.push({ text, turnIds: [turnId], objectiveId: objective.id });
  });
  agent("wrap_up", "Before we close, is there anything important I missed?");
  const extraId = sme(EXTRA.answer);
  facts.push({ text: EXTRA.fact, turnIds: [extraId], objectiveId: null });
  agent("close", "Thank you, that was very helpful. The interview is complete.");
  
  const understanding = understandingModelSchema.parse({
    objectives: plan.objectives.map((o) => ({ id: o.id, coverage: "sufficient", missing: [], attempts: 1 })),
    facts,
    openThreads: [],
    contradictions: [],
    emergentObjectives: [],
    steering: "",
    wrapUpReady: true,
  });
  
  await prisma.$transaction(async (tx) => {
    await tx.interviewSession.create({
      data: {
        id: sessionId,
        requestId,
        briefId: brief.id,
        smeUserId,
        status: "ended",
        provider: IN_APP_INTERVIEW_PROVIDER,
        maxObjectiveAttempts: 3,
        maxMinutes: request.interviewMaxMinutes,
        maxTurns: request.interviewMaxTurns,
        briefVersion: brief.version,
        interviewVersion: IN_APP_INTERVIEW_VERSION,
        plan,
        understanding,
        understandingVersion: turns.length,
        transport: "http",
        endedAt: new Date(start + turns.length * 60_000),
        createdAt: new Date(start),
        updatedAt: new Date(),
      },
    });
    await tx.interviewObjectiveProgress.createMany({
      data: plan.objectives.map((o) => ({
        sessionId,
        objectiveId: o.id,
        statement: o.statement,
        priority: o.priority,
        coverage: "sufficient",
        attempts: 1,
        missing: [],
        updatedAt: new Date(),
      })),
    });
    await tx.interviewTurn.createMany({
      data: turns.map((t, i) => ({
        id: t.id,
        sessionId,
        sequence: i + 1,
        role: t.role,
        move: t.move as never,
        text: t.text,
        spokenText: t.text,
        createdAt: new Date(start + i * 60_000),
      })),
    });
  });
  
  console.log(`session ${sessionId}: ended, ${turns.length} turns, ${plan.objectives.length} discussion points, ${facts.length} facts`);
  for (const o of plan.objectives) {
    console.log(`- ${o.statement}: ${facts.filter((f) => f.objectiveId === o.id).length} facts`);
  }
  console.log(`- (outside the plan): ${facts.filter((f) => f.objectiveId === null).length} fact`);
  await prisma.$disconnect();
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
