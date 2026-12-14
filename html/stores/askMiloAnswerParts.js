// askMiloAnswerParts.js — splits an askMilo answer (a turn's stdout) into the parts the DME page shows apart.
// No Vue, no Pinia: EdunatorPanel's splitContent, Save All and dmeSessionTurns.controlStringOf all call it, and
// server/test/askmilo-answer-parts.test.js runs it in node.
//
//   answerPartsOf(stdoutText, { isResponseComplete })  ->  { response, control, workingList }
//     response     markdown for the Response panel
//     control      every <control> block's contents, each prefixed with \x00 (EdunatorPanel splits on it)
//     workingList  every <working> block's text, in order; shown in the Activity panel, never in the answer
//
// The model may embed two kinds of block in its answer:
//   <control>...</control>  HTML for the Visualization panel. A <working> inside it is not special.
//   <working>...</working>  thinking between tool calls. A <control> inside it is working text, not a panel.
// A <working> left unclosed ends at the first ANSWER_START_TEXT after it: every answer begins with the **re: line,
// so text from there on is the answer. One with no ANSWER_START_TEXT after it stays working text while the answer
// streams. When the response is complete and holds no answer text at all, the working text is shown as the answer
// (fail open: never a blank answer).
// While streaming, an unclosed <control> is held back until it closes, and a half-arrived opening tag at the very
// end is held back so "<wor" never flashes into the answer.

export const ANSWER_START_TEXT = '**re:';

const CONTROL_CLOSE_TEXT = '</control>';
const WORKING_CLOSE_TEXT = '</working>';
const BLOCK_OPEN_PATTERN_SOURCE = '<(control|working)\\b[^>]*>';
const STRAY_WORKING_CLOSE_PATTERN = /<\/working>/g;
const HELD_BACK_TAG_TEXT_LIST = ['<control>', '<working>'];

// the length of the longest end of streamedText that is a strict start of one of tagTextList ("<wo" for "<working>")
const partialTagLengthOf = (streamedText, tagTextList) => {
	for (let tailLength = Math.min(streamedText.length, 9); tailLength > 0; tailLength--) {
		const tailText = streamedText.slice(-tailLength);
		if (tagTextList.some((tagText) => tagText.length > tailLength && tagText.startsWith(tailText))) return tailLength;
	}
	return 0;
};

export const answerPartsOf = (stdoutText, partsOptions) => {
	if (!partsOptions || typeof partsOptions.isResponseComplete !== 'boolean') {
		throw new Error('answerPartsOf: REFUSED: isResponseComplete (true or false) is required');
	}
	const { isResponseComplete } = partsOptions;
	const rawText = String(stdoutText || '');
	const responsePieceList = [];
	const workingList = [];
	let control = '';
	let scanIndex = 0;
	const blockOpenPattern = new RegExp(BLOCK_OPEN_PATTERN_SOURCE, 'g'); // per call: a shared /g pattern carries lastIndex between calls

	while (scanIndex < rawText.length) {
		blockOpenPattern.lastIndex = scanIndex;
		const openMatch = blockOpenPattern.exec(rawText);
		if (!openMatch) {
			responsePieceList.push(rawText.slice(scanIndex));
			break;
		}
		responsePieceList.push(rawText.slice(scanIndex, openMatch.index));
		const blockStartIndex = openMatch.index + openMatch[0].length;

		if (openMatch[1] === 'control') {
			const controlCloseIndex = rawText.indexOf(CONTROL_CLOSE_TEXT, blockStartIndex);
			if (controlCloseIndex === -1) break; // unclosed: held back until it closes
			control += '\x00' + rawText.slice(blockStartIndex, controlCloseIndex);
			scanIndex = controlCloseIndex + CONTROL_CLOSE_TEXT.length;
			continue;
		}

		const workingCloseIndex = rawText.indexOf(WORKING_CLOSE_TEXT, blockStartIndex);
		const answerStartIndex = rawText.indexOf(ANSWER_START_TEXT, blockStartIndex);
		const isClosedBeforeAnswer = workingCloseIndex !== -1 && (answerStartIndex === -1 || workingCloseIndex < answerStartIndex);
		if (isClosedBeforeAnswer) {
			workingList.push(rawText.slice(blockStartIndex, workingCloseIndex));
			scanIndex = workingCloseIndex + WORKING_CLOSE_TEXT.length;
			continue;
		}
		if (answerStartIndex !== -1) {
			workingList.push(rawText.slice(blockStartIndex, answerStartIndex));
			scanIndex = answerStartIndex;
			continue;
		}
		const unendedWorkingText = rawText.slice(blockStartIndex);
		workingList.push(isResponseComplete ? unendedWorkingText : unendedWorkingText.slice(0, unendedWorkingText.length - partialTagLengthOf(unendedWorkingText, [WORKING_CLOSE_TEXT, ANSWER_START_TEXT])));
		break;
	}

	// a </working> whose block was ended early by the answer line is left over in the answer: it is not answer text
	let response = responsePieceList.join('').replace(STRAY_WORKING_CLOSE_PATTERN, '');
	if (!isResponseComplete) {
		response = response.slice(0, response.length - partialTagLengthOf(response, HELD_BACK_TAG_TEXT_LIST));
	}
	if (isResponseComplete && !response.trim() && workingList.some((workingText) => workingText.trim())) {
		response = workingList.join('\n\n');
	}
	return { response, control, workingList };
};
