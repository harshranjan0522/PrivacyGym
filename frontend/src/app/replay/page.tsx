import { Suspense } from "react";
import Link from "next/link";
import PageIntro from "@/components/PageIntro";
import ReplayView from "./ReplayView";

export default function ReplayPage() {
  return (
    <>
      <PageIntro title="Run details" action={<><Link className="btn" href="/run">Run history</Link><Link className="btn" href="/leaderboard">Benchmarks</Link></>}>
        Follow a live run or review a past attempt, including the prompt, responses, tool calls and grader checks.
      </PageIntro>
      <Suspense fallback={<p className="loading-state" role="status">Loading replay…</p>}>
        <ReplayView />
      </Suspense>
    </>
  );
}
