import Link from "next/link";
import FlowDiagram from "./FlowDiagram";
import BenchIcon from "@/components/BenchIcon";

export default function HowItWorks() {
  return (
    <div className="guide-page">
      <div className="guide-top">
        <div><h1>How is it done?</h1><p className="lead">Follow a request from the first record to the final privacy score.</p></div>
      </div>
      <FlowDiagram />
      <div className="guide-bottom">
        <div><h2>Ready to run your own test?</h2><p className="muted">Start with a seeded scenario or build a benchmark around your dataset.</p></div>
        <Link className="btn primary" href="/run">Start benchmarking <BenchIcon name="arrow" size={18} /></Link>
      </div>
    </div>
  );
}
