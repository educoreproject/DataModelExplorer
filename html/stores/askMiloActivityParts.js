// askMiloActivityParts.js — arranges a turn's process log (its stderr HTML) around askMilo's <working> notes in the
// Activity panel. No Vue, no Pinia: EdunatorPanel calls it, and server/test/askmilo-activity-parts.test.js runs it in node.
//
//   activityPartsOf(stderrHtml, { hasWorkingNotes })  ->  { leadingLogHtml, closingLogHtml, heartbeatCount }
//     leadingLogHtml   the log shown ABOVE the working notes
//     closingLogHtml   the log shown BELOW them: from askMilo's final cost line to the end (cost, query log,
//                      "Session saved: ..."), so the panel always ends with the cost line and the saved session.
//                      '' until the cost line has arrived.
//     heartbeatCount   how many heartbeat lines the log holds
//
// Two rulings (TQ, 2026-12-14):
//   1. The cost line and "Session saved" come last, after the notes, live and when a saved session is redrawn.
//   2. Heartbeat lines prove the process is alive until the first note appears. Once there is a note they are
//      folded into one count line, in the place of the first heartbeat, so they no longer bury the notes.
//
// The log is HTML: ws-graphinator escapes everything askMilo writes, and adds its own heartbeat spans. Because the
// escaped text can never contain a literal "<span", HEARTBEAT_SPAN_PATTERN matches only the server's own heartbeats.
// A heartbeat can land in the middle of a line askMilo is still writing, so heartbeats are matched as spans, not lines.

// ws-graphinator.js heartbeatInterval: <span style="color:#e74c3c">♥ heartbeat: Process ALIVE 3:04:05 PM</span>\n
export const HEARTBEAT_SPAN_PATTERN = /<span style="color:#[0-9a-fA-F]{6}">[^<]* heartbeat: Process ALIVE [^<]*<\/span>\n?/g;

// askMilo.js result summary, both modes: "Cost: $1.4520  (264034 input / 5275 output)  Model: ...  Elapsed: ..."
// The per-stage lines ("[Expand] Cost: $9.0000", "... | Cost: $0.0100") carry no "(N input / M output)", so never match.
export const FINAL_COST_LINE_PATTERN = /Cost: \$[0-9]+\.?[0-9]*\s+\([0-9]+ input \/ [0-9]+ output\)/;

const heartbeatCountHtmlOf = (heartbeatCount) =>
	`<span class="activity-heartbeat-count" data-testid="activity-heartbeat-count">${heartbeatCount} ${heartbeatCount === 1 ? 'heartbeat' : 'heartbeats'}: Process ALIVE</span>\n`;

// every heartbeat span out of the log, the first replaced by the count line
const heartbeatsFoldedOf = (stderrHtml, heartbeatCount) => {
	let isFirstHeartbeat = true;
	return stderrHtml.replace(HEARTBEAT_SPAN_PATTERN, () => {
		if (!isFirstHeartbeat) return '';
		isFirstHeartbeat = false;
		return heartbeatCountHtmlOf(heartbeatCount);
	});
};

// the character offset where the last final-cost line starts, or -1 while it has not arrived
const finalCostLineStartOf = (logHtml) => {
	const lineTextList = logHtml.split('\n');
	let lineStartOffset = logHtml.length + 1;
	for (let lineIndex = lineTextList.length - 1; lineIndex >= 0; lineIndex--) {
		lineStartOffset -= lineTextList[lineIndex].length + 1;
		if (FINAL_COST_LINE_PATTERN.test(lineTextList[lineIndex].replace(HEARTBEAT_SPAN_PATTERN, ''))) return lineStartOffset;
	}
	return -1;
};

export const activityPartsOf = (stderrHtml, activityOptions) => {
	if (typeof stderrHtml !== 'string') {
		throw new Error(`activityPartsOf: REFUSED: stderrHtml must be a string, got ${typeof stderrHtml}`);
	}
	if (!activityOptions || typeof activityOptions.hasWorkingNotes !== 'boolean') {
		throw new Error('activityPartsOf: REFUSED: hasWorkingNotes (true or false) is required');
	}

	const heartbeatCount = (stderrHtml.match(HEARTBEAT_SPAN_PATTERN) || []).length;
	const logHtml = activityOptions.hasWorkingNotes && heartbeatCount > 0 ? heartbeatsFoldedOf(stderrHtml, heartbeatCount) : stderrHtml;

	const closingStartOffset = finalCostLineStartOf(logHtml);
	if (closingStartOffset === -1) return { leadingLogHtml: logHtml, closingLogHtml: '', heartbeatCount };
	return { leadingLogHtml: logHtml.slice(0, closingStartOffset), closingLogHtml: logHtml.slice(closingStartOffset), heartbeatCount };
};
