import { isAgedAgeingBucket, type AgeingBucketCount } from "@/lib/analytics";
import { formatRupeesAsCrore } from "@/lib/money";

/**
 * Compact accessible line chart for open claims by ageing bucket.
 *
 * The polyline is SVG (stretched to the plot box) while the points, counts and
 * labels are HTML, so text stays legible from 390px to wide desktop widths. The
 * exact table lives in the panel's screen-reader fallback.
 */
export function AgeingLineChart({
  agedFromDays,
  buckets,
}: {
  agedFromDays: number;
  buckets: AgeingBucketCount[];
}) {
  if (buckets.length === 0) {
    return (
      <p className="text-muted-ink px-4 py-6 text-center text-xs">
        No open claims to age.
      </p>
    );
  }

  const max = Math.max(1, ...buckets.map((bucket) => bucket.count));
  const points = buckets.map((bucket, index) => {
    const x = ((index + 0.5) / buckets.length) * 100;
    const y = 10 + (1 - bucket.count / max) * 80;
    return {
      bucket,
      x,
      y,
      aged: isAgedAgeingBucket(bucket, agedFromDays),
    };
  });
  const polyline = points.map((point) => `${point.x},${point.y}`).join(" ");
  const area = `0,90 ${polyline} 100,90`;
  const hasAged = points.some((point) => point.aged);
  const description = buckets
    .map(
      (bucket) =>
        `${bucket.label}: ${bucket.count} open claims, ${formatRupeesAsCrore(
          BigInt(bucket.amount),
        )}`,
    )
    .join("; ");

  return (
    <figure
      aria-label={`Open claims by ageing bucket line chart. ${description}.`}
      className="px-3 py-2.5 sm:px-4"
      role="img"
    >
      <div aria-hidden="true" className="flex min-w-0 items-stretch gap-2">
        <div className="text-muted-ink relative h-36 w-8 shrink-0 text-[10px] tabular-nums">
          <span className="absolute top-[10%] right-0 -translate-y-1/2">
            {max.toLocaleString("en-IN")}
          </span>
          <span className="absolute top-1/2 right-0 -translate-y-1/2">
            {Math.ceil(max / 2).toLocaleString("en-IN")}
          </span>
          <span className="absolute top-[90%] right-0 -translate-y-1/2">0</span>
        </div>

        <div className="relative h-36 min-w-0 flex-1">
          <svg
            aria-hidden="true"
            className="absolute inset-0 h-full w-full overflow-visible"
            preserveAspectRatio="none"
            viewBox="0 0 100 100"
          >
            {[10, 50, 90].map((y) => (
              <line
                key={y}
                stroke="#e4e8e2"
                strokeDasharray={y === 90 ? undefined : "2 3"}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                x1="0"
                x2="100"
                y1={y}
                y2={y}
              />
            ))}
            <polygon fill="#0f766e" fillOpacity="0.08" points={area} />
            <polyline
              fill="none"
              points={polyline}
              stroke="#0f766e"
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeWidth="2.5"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {points.map(({ aged, bucket, x, y }) => (
            <span
              className="absolute -translate-x-1/2 -translate-y-1/2"
              key={bucket.label}
              style={{ left: `${x}%`, top: `${y}%` }}
            >
              <span
                className={`block size-2.5 rounded-full ring-2 ring-white ${
                  aged ? "bg-amber-500" : "bg-brand"
                }`}
              />
            </span>
          ))}

          {points.map(({ bucket, x, y }) => (
            <span
              className="text-ink absolute -translate-x-1/2 -translate-y-[145%] text-[10px] font-semibold tabular-nums"
              key={`${bucket.label}-count`}
              style={{ left: `${x}%`, top: `${y}%` }}
            >
              {bucket.count.toLocaleString("en-IN")}
            </span>
          ))}
        </div>
      </div>

      <div
        aria-hidden="true"
        className="text-muted-ink mt-1.5 ml-10 grid gap-1 text-center text-[10px] leading-3"
        style={{
          gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))`,
        }}
      >
        {buckets.map((bucket) => (
          <span className="truncate" key={bucket.label} title={bucket.label}>
            {bucket.label}
          </span>
        ))}
      </div>

      {hasAged && (
        <p
          aria-hidden="true"
          className="text-muted-ink mt-1.5 ml-10 flex items-center gap-1.5 text-[10px]"
        >
          <span className="size-2 rounded-full bg-amber-500" />
          Aged ({agedFromDays}+ days)
        </p>
      )}
    </figure>
  );
}
