import {
  Braces,
  Check,
  Circle,
  Clock3,
  CornerDownRight,
  Play,
  Terminal,
} from "lucide-react";
import { displayArg } from "./help";

export type Output = {
  program: string;
  stdout: string;
  stderr: string;
  status: number | null;
  timedOut: boolean;
  truncated: boolean;
  elapsedMs: number;
};
type Props = {
  program: string;
  args: string[];
  result: Output | null;
  enabled: boolean;
  busy: boolean;
  run: () => void;
};

export function Console({ program, args, result, enabled, busy, run }: Props) {
  return (
    <section className="console" aria-label="Run console">
      <div className="console-heading">
        <div>
          <Terminal size={17} />
          <h2>Run console</h2>
        </div>
        <button className="run" disabled={!enabled} onClick={run}>
          <Play size={13} />
          {busy ? "Running…" : "Run command"}
        </button>
      </div>
      <div className="console-body">
        <div className="console-label">
          <Braces size={12} />
          Argument preview
        </div>
        <code className="preview" data-testid="preview">
          <span className="prompt">❯</span>
          {program ? (
            <>
              <b>{displayArg(program)}</b>
              {args.map((arg, i) => (
                <span key={i}> {displayArg(arg)}</span>
              ))}
            </>
          ) : (
            <span className="placeholder">
              Choose an executable to preview its arguments.
            </span>
          )}
        </code>
        <div className="output-head">
          <div className="console-label">
            <CornerDownRight size={13} />
            Output
          </div>
          {result && (
            <div className="metadata">
              <Clock3 size={12} />
              {result.elapsedMs} ms<span>·</span>
              {result.timedOut
                ? "Timed out"
                : "Exit " + (result.status ?? "signal")}
              {result.truncated && " · truncated"}
            </div>
          )}
        </div>
        {result ? (
          <div className="output" aria-live="polite">
            {result.stdout && (
              <pre aria-label="Standard output">{result.stdout}</pre>
            )}
            {result.stderr && (
              <pre aria-label="Standard error" className="stderr">
                {result.stderr}
              </pre>
            )}
            {!result.stdout && !result.stderr && (
              <div className="empty-output">
                <Check size={13} />
                No output captured.
              </div>
            )}
          </div>
        ) : (
          <div className="empty-output">
            <Circle size={8} />
            {busy ? "Command is running…" : "Waiting for a run."}
          </div>
        )}
      </div>
    </section>
  );
}
