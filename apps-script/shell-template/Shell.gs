/**
 * Pocketools tool shell. This is the ONLY code in a client's copy.
 * All logic and screens live in the tool library (added under Libraries as "Tool",
 * pinned to a numbered version, never HEAD/development mode).
 */
var TOOL_SLUG = 'job-portal';

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Pocketools')
    .addItem('Install', 'install')
    .addItem('Open my app', 'openApp')
    .addToUi();
}

function install() { return Tool.install(TOOL_SLUG); }      // checks licence, creates tabs, folders and timers
function openApp() { return Tool.openApp(); }
function doGet(e) { return Tool.doGet(e, TOOL_SLUG); }
function doPost(e) { return Tool.doPost(e, TOOL_SLUG); }

/** Every call from the web pages: google.script.run.api('getJobs', args) */
function api(name, args) { return Tool.api(name, args, TOOL_SLUG); }

/** Timers point here, because a timer can only call a function in this file. */
function runTimer(name) { return Tool.runTimer(name, TOOL_SLUG); }
function dailyTimer() { return runTimer('daily'); }
function mondayTimer() { return runTimer('monday'); }
