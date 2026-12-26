"use client";
import LiveStatusBoard from "@/components/reports/LiveStatusBoard";

export default function RankingPage() {
  return (
    <div className="p-4 md:p-6">
      <div className="mb-4 rounded-2xl p-5 text-white shadow-lg" style={{ background: "linear-gradient(135deg,#0f172a,#1e293b)" }}>
        <h1 className="text-2xl font-extrabold">🏆 Agent Ranking</h1>
        <p className="text-sm opacity-80 mt-0.5">Agent-wise Live Status — Pipeline aur Delivered ki live ranking</p>
      </div>

      <LiveStatusBoard />
    </div>
  );
}
