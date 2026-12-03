import type { Document } from "./documents";
import { reviewItems } from "./recipientReview";
type Props = {
  doc: Document;
  items: ReturnType<typeof reviewItems>;
  accepted: boolean;
  inspected: boolean;
  exact: boolean;
  skip: (key: string) => void;
  accept: () => void;
};
export function ProfileReview({
  doc,
  items,
  accepted,
  inspected,
  exact,
  skip,
  accept,
}: Props) {
  return (
    <section className="card recipient-review">
      <h2>Review this profile</h2>
      {items.length > 0 && (
        <p>
          Replace the omitted values in Controls. Use the file chooser for
          paths.
        </p>
      )}
      {items.map((i) => (
        <div key={i.key} className="review-field">
          <div>
            <code>{i.name}</code>
            <small>
              {i.type} ·{" "}
              {i.missingRows
                ? "Include this replacement in Exact arguments"
                : i.filled
                  ? "Replaced"
                  : i.skipped
                    ? "Skipped"
                    : !i.matches
                      ? "Field changed or unavailable"
                      : i.optional
                        ? "Optional"
                        : "Replacement needed"}
            </small>
          </div>
          {i.optional && !i.done && (
            <button
              className="secondary"
              disabled={!inspected}
              onClick={() => skip(i.key)}
            >
              Skip {i.name}
            </button>
          )}
        </div>
      ))}
      {items.some((i) => !i.matches) && (
        <p>
          Restore the original field mapping, request an updated profile, or
          start a new command to build a different invocation.
        </p>
      )}
      {doc.review?.exactDropped && (
        <p>
          Exact argument rows were omitted. Review the generated arguments or
          rebuild the rows in Exact arguments.
        </p>
      )}
      <button
        className="secondary"
        disabled={!inspected || accepted || items.some((i) => !i.done)}
        onClick={accept}
      >
        {accepted
          ? "Arguments reviewed"
          : exact
            ? "Use reviewed Exact arguments"
            : "Use reviewed controls"}
      </button>
    </section>
  );
}
