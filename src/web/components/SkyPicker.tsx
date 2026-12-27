import { useSyncExternalStore, type ReactNode } from "react";
import type { Condition, Phase } from "../../core/weather";
import { liveWeather, skyChoiceStore } from "../ambient";
import { CONDITIONS, PHASES } from "../lib/skyChoice";
import { weatherLine } from "../lib/skyLine";

const WEATHER_NAME: Record<Condition | "live", string> = {
  live: "Live", clear: "Clear", cloudy: "Cloudy", fog: "Fog", rain: "Rain", storm: "Storm", snow: "Snow",
};
const PHASE_NAME: Record<Phase | "live", string> = { live: "Live", dawn: "Dawn", day: "Day", dusk: "Dusk", night: "Night" };

const CLOUD = "M7 15a4 4 0 0 1 .6-7.9A5.5 5.5 0 0 1 18 8.6 3.3 3.3 0 0 1 17.6 15Z";
const PIN = (
  <>
    <path d="M12 21s6.5-6 6.5-11a6.5 6.5 0 0 0-13 0c0 5 6.5 11 6.5 11Z" />
    <circle cx="12" cy="10" r="2.3" />
  </>
);
const WEATHER_ICON: Record<Condition | "live", ReactNode> = {
  live: PIN,
  clear: (
    <>
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
    </>
  ),
  cloudy: <path d="M7 17.5a4 4 0 0 1 .6-7.9A5.5 5.5 0 0 1 18 11.1a3.3 3.3 0 0 1-.4 6.4Z" />,
  fog: <path d="M4 8h11M7 12h13M4 16h9M16 16h4" />,
  rain: <path d={`${CLOUD}M8 18l-1 2.5M12.5 18l-1 2.5M17 18l-1 2.5`} />,
  storm: <path d={`${CLOUD}M13 13l-3 4.5h3.5L11 21.5`} />,
  snow: <path d={`${CLOUD}M8 19h.01M12 18.5h.01M16 19h.01M10 21.5h.01M14 21.5h.01`} />,
};

function Row<T extends string>(props: { legend: string; name: string; options: readonly T[]; names: Record<T, string>; value: T; onPick: (v: T) => void; face: (v: T) => ReactNode }) {
  const { legend, name, options, names, value, onPick, face } = props;
  return (
    <fieldset className="relative mt-4">
      <legend className="text-[15px] font-medium">{legend}</legend>
      <div className="sky-tiles">
        {options.map((o) => (
          <label key={o} className="sky-tile">
            <input type="radio" name={name} value={o} checked={value === o} onChange={() => onPick(o)} />
            {face(o)}
            <span>{names[o]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The sky over the well: follow the real one, or pin a favourite. Saved on this device, shown at once. */
export function SkyPicker() {
  const choice = useSyncExternalStore(skyChoiceStore.subscribe, skyChoiceStore.get);
  const live = useSyncExternalStore(skyChoiceStore.subscribe, liveWeather);
  const now = weatherLine(live);
  return (
    <section aria-labelledby="sky-title" className="slab grain px-4 py-5 sm:px-6">
      <h2 id="sky-title" className="relative text-lg font-bold">
        Sky
      </h2>
      <p className="relative mt-1 text-xs text-muted">
        Live follows the weather and daylight where you are. {now ? `Right now: ${now}.` : "The weather there isn't known yet."}
      </p>
      <Row
        legend="Weather"
        name="sky-weather"
        options={["live", ...CONDITIONS] as const}
        names={WEATHER_NAME}
        value={choice.weather}
        onPick={(weather) => skyChoiceStore.set({ ...choice, weather })}
        face={(o) => (
          <svg viewBox="0 0 24 24" width={26} height={26} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {WEATHER_ICON[o]}
          </svg>
        )}
      />
      <Row
        legend="Time of day"
        name="sky-phase"
        options={["live", ...PHASES] as const}
        names={PHASE_NAME}
        value={choice.phase}
        onPick={(phase) => skyChoiceStore.set({ ...choice, phase })}
        face={(o) => <i aria-hidden="true" className="sky-swatch" data-swatch={o} />}
      />
      <p className="relative mt-3 text-xs text-muted">Saved on this device.</p>
    </section>
  );
}
