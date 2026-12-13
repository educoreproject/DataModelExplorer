'use strict';

// mcpDoor.js — the question runner's MCP door (EDUcoreDmeOntology finish, phase S2, 2026-12-12; work order S0 "a third mode runs
// the same questions through an MCP client against the local door"). Each answer is a FRESH agent: it logs in through the
// server's own OAuth flow (mcpBenchLogin.js), connects an MCP client to <baseUrl>/mcp with that bearer token, and learns what an
// MCP agent learns at connection: the server's `instructions` and its tool list. A model is then given the question set's
// agentSystemText followed by those instructions as its system text, and the server's tools as its tools; every tool call it
// makes is made through the MCP client, until it stops asking (or maxToolTurnCount is reached, which marks the answer cut off).
//
// The answer record has the fields askMilo's answers have (so scoreQuestionSet.js reads both alike), plus door 'mcp' and the
// sha256 of the instructions the agent received.
//
//   askOnceThroughMcp({ questionSet, question, runNumber, baseUrl, credentialFilePath, anthropicApiKey }, callback(errorText, answerRecord))
//   mcpDoorRefusalFor(questionSet) -> '' | the reason the question file cannot drive the door (pure)
//   costUsdFor({ priceByModel, modelName, inputTokenCount, outputTokenCount }) -> number (pure; an unpriced model throws)
//
// Async style: callback(errString, result). The MCP SDK and the Anthropic SDK offer only promises; each is met with .then(...)
// at the call and handed on as a callback, never awaited.

const crypto = require('crypto');
const Anthropic = require('@anthropic-ai/sdk');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { obtainMcpAccessToken } = require('./mcpBenchLogin');

const REQUIRED_MCP_DOOR_PROPERTY_LIST = ['agentSystemText', 'maxToolTurnCount', 'maxOutputTokenCount', 'priceUsdPerMillionTokensByModel'];

const mcpDoorRefusalFor = (questionSet) => {
	const mcpDoor = questionSet.mcpDoor;
	if (!mcpDoor) return 'the question file has no mcpDoor block';
	const missingList = REQUIRED_MCP_DOOR_PROPERTY_LIST.filter((propertyName) => mcpDoor[propertyName] === undefined);
	if (missingList.length) return `mcpDoor lacks ${missingList.join(', ')}`;
	if (!mcpDoor.priceUsdPerMillionTokensByModel[questionSet.modelName]) return `mcpDoor.priceUsdPerMillionTokensByModel has no price for the model ${questionSet.modelName}`;
	return '';
};

const costUsdFor = ({ priceByModel, modelName, inputTokenCount, outputTokenCount }) => {
	const modelPrice = priceByModel[modelName];
	if (!modelPrice || typeof modelPrice.input !== 'number' || typeof modelPrice.output !== 'number') {
		throw new Error(`mcpDoor.costUsdFor: no price for model ${modelName}`);
	}
	return (inputTokenCount / 1e6) * modelPrice.input + (outputTokenCount / 1e6) * modelPrice.output;
};

const toolResultTextOf = (toolResult) => (toolResult.content || []).map((contentPart) => (contentPart.type === 'text' ? contentPart.text : JSON.stringify(contentPart))).join('\n');

const askOnceThroughMcp = ({ questionSet, question, runNumber, baseUrl, credentialFilePath, anthropicApiKey }, callback) => {
	const startedAt = new Date();
	const { mcpDoor, modelName } = questionSet;
	obtainMcpAccessToken({ baseUrl, credentialFilePath }, (loginError, login) => {
		if (loginError) {
			callback(loginError);
			return;
		}
		const mcpClient = new Client({ name: 'askMiloQuestionSet-mcpDoor', version: '1.0.0' });
		const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${login.accessToken}` } } });
		const closeThen = (finish) => mcpClient.close().then(finish, finish);
		mcpClient.connect(transport).then(() => mcpClient.listTools()).then((toolListing) => {
			const instructionText = mcpClient.getInstructions() || '';
			const toolList = toolListing.tools.map((mcpTool) => ({ name: mcpTool.name, description: mcpTool.description || '', input_schema: mcpTool.inputSchema }));
			const anthropicClient = new Anthropic({ apiKey: anthropicApiKey });
			const systemText = `${mcpDoor.agentSystemText}\n\n${instructionText}`;
			const messageList = [{ role: 'user', content: question.questionText }];
			const toolCallList = [];
			const tally = { inputTokenCount: 0, outputTokenCount: 0 };
			const finishWith = (errorText, answerFields) => closeThen(() => {
				if (errorText) {
					callback(errorText);
					return;
				}
				callback('', {
					questionRefId: question.questionRefId,
					runNumber,
					door: 'mcp',
					questionText: question.questionText,
					modelName,
					mcpInstructionSha256: crypto.createHash('sha256').update(instructionText).digest('hex'),
					mcpToolNameList: toolList.map((oneTool) => oneTool.name),
					toolCallList,
					costUsd: costUsdFor({ priceByModel: mcpDoor.priceUsdPerMillionTokensByModel, modelName, ...tally }),
					inputTokenCount: tally.inputTokenCount,
					outputTokenCount: tally.outputTokenCount,
					elapsedSeconds: (Date.now() - startedAt.getTime()) / 1000,
					startedAt: startedAt.toISOString(),
					mockApi: false,
					...answerFields,
				});
			});
			const takeTurn = (turnNumber) => {
				anthropicClient.messages.create({ model: modelName, max_tokens: mcpDoor.maxOutputTokenCount, system: systemText, tools: toolList, messages: messageList }).then((modelReply) => {
					tally.inputTokenCount += modelReply.usage.input_tokens;
					tally.outputTokenCount += modelReply.usage.output_tokens;
					messageList.push({ role: 'assistant', content: modelReply.content });
					const toolUseList = modelReply.content.filter((contentPart) => contentPart.type === 'tool_use');
					const answerText = modelReply.content.filter((contentPart) => contentPart.type === 'text').map((contentPart) => contentPart.text).join('\n');
					if (modelReply.stop_reason !== 'tool_use' || toolUseList.length === 0) {
						finishWith('', { answerText, stopReason: modelReply.stop_reason, answerCutOff: modelReply.stop_reason === 'max_tokens' });
						return;
					}
					if (turnNumber >= mcpDoor.maxToolTurnCount) {
						finishWith('', { answerText, stopReason: 'maxToolTurnCount', answerCutOff: true });
						return;
					}
					const toolResultList = [];
					const callToolFrom = (toolIndex) => {
						if (toolIndex === toolUseList.length) {
							messageList.push({ role: 'user', content: toolResultList });
							takeTurn(turnNumber + 1);
							return;
						}
						const toolUse = toolUseList[toolIndex];
						toolCallList.push(toolUse.name);
						mcpClient.callTool({ name: toolUse.name, arguments: toolUse.input }).then(
							(toolResult) => {
								toolResultList.push({ type: 'tool_result', tool_use_id: toolUse.id, content: toolResultTextOf(toolResult), is_error: toolResult.isError === true });
								callToolFrom(toolIndex + 1);
							},
							(toolError) => {
								toolResultList.push({ type: 'tool_result', tool_use_id: toolUse.id, content: `tool call failed: ${toolError.message}`, is_error: true });
								callToolFrom(toolIndex + 1);
							},
						);
					};
					callToolFrom(0);
				}, (modelError) => finishWith(`mcpDoor: the model call failed on ${question.questionRefId} run ${runNumber}: ${modelError.message}`));
			};
			takeTurn(1);
		}, (connectError) => closeThen(() => callback(`mcpDoor: connecting to ${baseUrl}/mcp failed: ${connectError.message}`)));
	});
};

module.exports = Object.freeze({ askOnceThroughMcp, mcpDoorRefusalFor, costUsdFor, toolResultTextOf });
