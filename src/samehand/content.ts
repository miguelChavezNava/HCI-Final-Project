/**
 * SameHand event content — edit this file to change wording, hunt items or
 * icebreakers without touching any screen code.
 */

/** The five items hidden around the activity area (from the team's final plan). */
export const HUNT_ITEMS = [
  { id: "car", label: "A toy car", emoji: "🚗" },
  { id: "duck", label: "A rubber duck", emoji: "🦆" },
  { id: "doll", label: "A doll", emoji: "🪆" },
  { id: "keychain", label: "A keychain", emoji: "🔑" },
  { id: "ball", label: "A sports ball", emoji: "⚽" },
];

/** Optional bonus item — not needed to claim the prize. */
export const HUNT_BONUS = { id: "chameleon", label: "Bonus: find the chameleon", emoji: "🦎" };

/** Colours of the printed group signs, in group order (Group 01, 02, …). */
export const GROUP_COLORS = [
  "#f28c38", // orange
  "#4a7bd0", // blue
  "#3f9d6a", // green
  "#c05ec9", // purple
  "#d9a520", // yellow
  "#d9534f", // red
  "#2fa7b5", // teal
  "#8a6d4b", // brown
];

export const GROUP_COLOR_NAMES = ["Orange", "Blue", "Green", "Purple", "Yellow", "Red", "Teal", "Brown"];

/**
 * Icebreakers: simple, and not tied to American culture (interview feedback).
 * Passing is always fine; the dashboard counts "asked" and "passed" separately.
 */
export const ICEBREAKERS = [
  "What’s a food from home you’d recommend to everyone here?",
  "Where would you take a visitor in your hometown?",
  "What’s one thing that surprised you when you came here?",
  "What song have you had on repeat lately?",
  "If you could learn any skill in a weekend, what would it be?",
  "What’s a small thing that made you happy this week?",
  "Morning person or night person?",
  "What’s a tradition from your family or culture that you love?",
  "What’s your favourite place on campus so far?",
  "Which language would you like to learn next, and why?",
  "What’s a skill you could teach someone in five minutes?",
  "Tea, coffee, or something else?",
];

/** What groups get at the table. Change the wording once the team picks the prize. */
export const PRIZE = {
  main: "Show this screen at the table to collect your group’s prize.",
  bonus: "You found the chameleon too — ask for the bonus prize!",
};

/** Where the hunt happens; keep it to one area so it doesn't feel daunting. */
export const HUNT_AREA = "the activity area around the SameHand table";
