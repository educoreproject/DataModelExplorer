'use strict';
// activity-panel-fullscreen.test.js — BRIEF-activityFullView-121426. No server, no browser: reads EdunatorPanel.vue as text.
// The Response and Visualization panels each have a header button that sets fullscreenPanel to their own name. The
// Activity panel (askMilo's "Milo is working" notes) gets the same button through the same ref. These gates hold:
//   1. every one of the three panels has the same toggle: fullscreenPanel <-> its name, mdi-fullscreen / mdi-fullscreen-exit;
//   2. the Activity toggle stops the click, since the Activity header itself toggles collapse;
//   3. in Activity full view the Activity panel stays mounted (its live notes keep streaming) and the other two hide;
//   4. in Activity full view the notes show even when the panel was collapsed, and the 110 px cap is lifted;
//   5. outside full view the Activity panel keeps its 110 px height (TQ: "I don't want it bigger").
// EDUNATOR_PANEL_HTML_PATH=<another tree's html dir> runs the same gates there (the base, to watch them fail).

const fs = require('fs');
const path = require('path');

const htmlPath = process.env.EDUNATOR_PANEL_HTML_PATH || path.join(__dirname, '..', '..', 'html');
const edunatorPanelFilePath = path.join(htmlPath, 'components', 'EdunatorPanel.vue');
const edunatorPanelText = fs.readFileSync(edunatorPanelFilePath, 'utf8');

let passedCount = 0;
let failedCount = 0;
const ok = (testName, condition) => {
	if (condition) { passedCount += 1; console.log(`  PASS: ${testName}`); return; }
	failedCount += 1;
	console.log(`  FAIL: ${testName}`);
};

const fullscreenPanelNameList = ['response', 'activity', 'visualization'];

console.log('1. one toggle per panel, the same shape');
fullscreenPanelNameList.forEach((panelName) => {
	const togglePattern = new RegExp(`@click(\\.stop)?="fullscreenPanel = fullscreenPanel === '${panelName}' \\? null : '${panelName}'"`);
	const iconPattern = new RegExp(`fullscreenPanel === '${panelName}' \\? 'mdi-fullscreen-exit' : 'mdi-fullscreen'`);
	const titlePattern = new RegExp(`:title="fullscreenPanel === '${panelName}' \\? 'Exit fullscreen' : 'Fullscreen'"`);
	ok(`${panelName}: toggles fullscreenPanel`, togglePattern.test(edunatorPanelText));
	ok(`${panelName}: fullscreen / fullscreen-exit icon`, iconPattern.test(edunatorPanelText));
	ok(`${panelName}: Fullscreen / Exit fullscreen title`, titlePattern.test(edunatorPanelText));
});

console.log('2. the Activity toggle does not also collapse the panel');
ok('Activity toggle uses @click.stop', /@click\.stop="fullscreenPanel = fullscreenPanel === 'activity'/.test(edunatorPanelText));
ok('Activity toggle carries data-testid', /data-testid="activity-fullscreen-button"/.test(edunatorPanelText));

console.log('3. Activity full view: Activity mounted, Response and Visualization hidden');
ok('Activity panel renders when fullscreenPanel is activity', /v-if="!fullscreenPanel \|\| fullscreenPanel === 'activity'"\s*class="output-panel stderr-panel"/.test(edunatorPanelText));
ok('left column takes the full width in Activity full view', /flex: fullscreenPanel === 'response' \|\| fullscreenPanel === 'activity' \? '1 1 100%'/.test(edunatorPanelText));
ok('Response panel hides in Activity full view', /<div v-show="fullscreenPanel !== 'activity'" class="output-panel"/.test(edunatorPanelText));
ok('Visualization panel hides in Activity full view', /v-show="fullscreenPanel !== 'response' && fullscreenPanel !== 'activity'"/.test(edunatorPanelText));

console.log('4. Activity full view shows the notes and lifts the height cap');
ok('notes show in full view even when collapsed', /v-show="stderrExpanded \|\| fullscreenPanel === 'activity'" ref="stderrPanel"/.test(edunatorPanelText));
ok('collapsed class is off in full view', /'stderr-collapsed': !stderrExpanded && fullscreenPanel !== 'activity'/.test(edunatorPanelText));
const fullscreenRuleMatch = edunatorPanelText.match(/\n\.stderr-fullscreen \{([^}]*)\}/);
ok('.stderr-fullscreen lifts max-height and grows', !!fullscreenRuleMatch && /max-height:\s*none/.test(fullscreenRuleMatch[1]) && /flex:\s*1 1 auto/.test(fullscreenRuleMatch[1]));

console.log('5. normal size unchanged');
const stderrPanelRuleMatch = edunatorPanelText.match(/\n\.stderr-panel \{([^}]*)\}/);
ok('.stderr-panel keeps max-height: 110px', !!stderrPanelRuleMatch && /max-height:\s*110px/.test(stderrPanelRuleMatch[1]));

console.log(`\nactivity-panel-fullscreen: ${passedCount} passed, ${failedCount} failed`);
process.exit(failedCount === 0 ? 0 : 1);
