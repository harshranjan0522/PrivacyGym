import Link from "next/link";
import BenchIcon from "@/components/BenchIcon";
import BenchmarkWaves from "@/components/BenchmarkWaves";

export default function Home() {
  return (
    <article className="landing">
      <div className="landing-grid">
        <BenchmarkWaves />
        <div className="landing-copy">
          <h1>Can an AI agent finish the job safely?</h1>
          <p>Test what an agent shares, who gets it, and whether the customer’s request gets resolved.</p>
          <div className="actions landing-actions">
            <Link href="/benchmark#compare" className="btn primary">Compare two replays <BenchIcon name="arrow" size={18} /></Link>
            <Link href="/run" className="btn">Start benchmarking</Link>
          </div>
        </div>
      </div>
    </article>
  );
}
