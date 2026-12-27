/** The pages under Settings that are one existing panel each. */
import { ConnectAI } from "../components/ConnectAI";
import { PushToggle } from "../components/PushToggle";
import { SettingsPage } from "../components/SettingsPage";
import { SkyPicker } from "../components/SkyPicker";

export const SettingsAI = () => (
  <SettingsPage title="Connect your AI">
    <ConnectAI />
  </SettingsPage>
);

export const SettingsSky = () => (
  <SettingsPage title="Sky">
    <SkyPicker />
  </SettingsPage>
);

export const SettingsReminders = () => (
  <SettingsPage title="Reminders">
    <PushToggle />
  </SettingsPage>
);
