'use strict';
// explorer-tools-by-role.js — startApiServer.ini [explorerToolsByRole], parsed once for the server's own decisions.
// Until 2026-12-13 only the browser read it (to filter the tool list it showed); now the WebSocket gate uses its role
// names to decide who may open an askMilo socket, and ws-graphinator suppresses the tools a role is not given.
//
// Input (from ini):  { super: { available: "getAllFromAskMilo", default: "Tool1,Tool2" }, ... }
// Output:            { super: { available: "getAllFromAskMilo", default: ["Tool1","Tool2"] }, ... }
//
// Comma-separated strings become arrays. The magic value "getAllFromAskMilo" stays a string: every tool askMilo offers.

const ALL_TOOLS_MARKER = 'getAllFromAskMilo';

const explorerToolsByRoleOf = ({ getConfig }) => {
	const rawSection = getConfig('explorerToolsByRole') || {};
	const toolsByRole = {};
	Object.keys(rawSection)
		.filter((roleName) => roleName !== 'ANNOTATION')
		.forEach((roleName) => {
			const roleSettings = rawSection[roleName];
			if (roleSettings && typeof roleSettings === 'object') {
				toolsByRole[roleName] = {
					available: roleSettings.available === ALL_TOOLS_MARKER
						? ALL_TOOLS_MARKER
						: String(roleSettings.available || '').split(',').map((toolName) => toolName.trim()).filter(Boolean),
					default: roleSettings.default
						? String(roleSettings.default).split(',').map((toolName) => toolName.trim()).filter(Boolean)
						: [],
				};
			}
		});
	return toolsByRole;
};

// the tools askMilo offers that this role is NOT given (case-insensitive, as the browser compares them); [] for a
// role given every tool. A role the map does not name is given nothing: every offered tool is withheld.
const toolsWithheldFromRole = ({ toolsByRole, userRoleName, offeredToolList }) => {
	const roleTools = toolsByRole[userRoleName];
	if (roleTools && roleTools.available === ALL_TOOLS_MARKER) {
		return [];
	}
	const givenToolNameList = roleTools ? roleTools.available.map((toolName) => toolName.toLowerCase()) : [];
	return offeredToolList.filter((toolName) => !givenToolNameList.includes(String(toolName).toLowerCase()));
};

module.exports = { explorerToolsByRoleOf, toolsWithheldFromRole, ALL_TOOLS_MARKER };
