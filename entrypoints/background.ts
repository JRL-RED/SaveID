import { routeMessages, runBackup, scheduleBackup } from '~/src/lib/scheduler';

export default defineBackground(() => {
  routeMessages();
  browser.alarms.onAlarm.addListener((alarm) => { if (alarm.name === 'saveid-backup') void runBackup().catch(() => {}); });
  browser.runtime.onStartup.addListener(() => { void scheduleBackup(); });
  browser.runtime.onInstalled.addListener((details) => {
    void scheduleBackup();
    if (details.reason === 'install') void browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)('/onboarding.html') });
  });
});
