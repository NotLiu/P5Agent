import { Link } from "react-router-dom";
import { Brush, Sparkles, Zap, Eye } from "lucide-react";

export default function HomePage() {
  return (
    <div data-component="HomePage" className="mx-auto flex max-w-4xl flex-col items-center gap-12 px-4 py-16">
      {/* Hero */}
      <div data-component="HomePage.Hero" className="flex flex-col items-center gap-4 text-center">
        <div className="flex items-center gap-3">
          <Brush size={40} className="text-accent" />
          <h1 className="text-4xl font-bold text-slate-100">P5Agent</h1>
        </div>
        <p className="max-w-2xl text-lg text-slate-400">
          A creative-coding agent that turns natural-language prompts into p5.js sketches.
          Powered by Claude, it iteratively generates, renders, and refines code until the
          sketch matches your vision.
        </p>
        <div className="mt-4 flex gap-3">
          <Link
            to="/sketch"
            className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-ink transition hover:brightness-110"
          >
            <Sparkles size={16} />
            Try It
          </Link>
          <Link
            to="/login"
            className="inline-flex items-center gap-2 rounded-lg border border-edge px-5 py-2.5 text-sm font-medium text-slate-300 transition hover:border-accent/50 hover:text-slate-100"
          >
            Sign Up
          </Link>
        </div>
      </div>

      {/* Features */}
      <div data-component="HomePage.Features" className="grid w-full grid-cols-1 gap-4 sm:grid-cols-3">
        <FeatureCard
          icon={<Sparkles size={24} className="text-accent" />}
          title="Prompt to Sketch"
          description="Describe what you want in plain English. The agent generates p5.js code that brings your idea to life."
        />
        <FeatureCard
          icon={<Eye size={24} className="text-accent2" />}
          title="Visual Feedback Loop"
          description="The agent renders each iteration, compares it to the target, and self-corrects until it converges."
        />
        <FeatureCard
          icon={<Zap size={24} className="text-amber-400" />}
          title="Track Your History"
          description="Sign up to save every sketch run — review prompts, token usage, and results on your personal dashboard."
        />
      </div>
    </div>
  );
}

function FeatureCard({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-edge bg-panel p-5">
      {icon}
      <h3 className="text-base font-semibold text-slate-200">{title}</h3>
      <p className="text-sm text-slate-400">{description}</p>
    </div>
  );
}
