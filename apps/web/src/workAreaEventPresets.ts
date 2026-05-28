/** Preset rows for Admin "create event" — keys map to i18n `eventPreset_*`. */

export type ApiEventType = "EARTHQUAKE" | "TYPHOON" | "FIRE" | "SECURITY" | "OTHER";

export type EventPresetRow = {
  /** Stable id for React key */
  id: string;
  type: ApiEventType;
  /** i18n key without namespace — passed to t() */
  titleKey: string;
};

const securityRow: EventPresetRow = {
  id: "security",
  type: "SECURITY",
  titleKey: "eventPreset_security",
};

const otherRow: EventPresetRow = { id: "other", type: "OTHER", titleKey: "eventPreset_other" };

function withSecurity(rows: EventPresetRow[]): EventPresetRow[] {
  return [...rows, securityRow];
}

/** Seed `WorkArea.code` values; unknown → Taiwan list. */
export const EVENT_PRESETS_BY_WORK_AREA: Record<string, EventPresetRow[]> = {
  tw: withSecurity([
    { id: "tw-eq", type: "EARTHQUAKE", titleKey: "eventPreset_tw_earthquake" },
    { id: "tw-ty", type: "TYPHOON", titleKey: "eventPreset_tw_typhoon" },
    { id: "tw-flood", type: "OTHER", titleKey: "eventPreset_tw_flood" },
    { id: "tw-mud", type: "OTHER", titleKey: "eventPreset_tw_mudslide" },
    { id: "tw-drought", type: "OTHER", titleKey: "eventPreset_tw_drought" },
  ]),
  ca: withSecurity([
    { id: "ca-bliz", type: "OTHER", titleKey: "eventPreset_ca_blizzard" },
    { id: "ca-cold", type: "OTHER", titleKey: "eventPreset_ca_coldwave" },
    { id: "ca-fire", type: "FIRE", titleKey: "eventPreset_ca_wildfire" },
    { id: "ca-flood", type: "OTHER", titleKey: "eventPreset_ca_flood" },
    { id: "ca-eq", type: "EARTHQUAKE", titleKey: "eventPreset_ca_eq_west" },
  ]),
  cn: withSecurity([
    { id: "cn-eq", type: "EARTHQUAKE", titleKey: "eventPreset_cn_earthquake" },
    { id: "cn-flood", type: "OTHER", titleKey: "eventPreset_cn_flood" },
    { id: "cn-ty", type: "TYPHOON", titleKey: "eventPreset_cn_typhoon" },
    { id: "cn-drought", type: "OTHER", titleKey: "eventPreset_cn_drought" },
    { id: "cn-cold", type: "OTHER", titleKey: "eventPreset_cn_coldwave" },
  ]),
  "de-muc": withSecurity([
    { id: "de-flood", type: "OTHER", titleKey: "eventPreset_de_flood" },
    { id: "de-rain", type: "OTHER", titleKey: "eventPreset_de_heavyrain" },
    { id: "de-hail", type: "OTHER", titleKey: "eventPreset_de_hail" },
    { id: "de-bliz", type: "OTHER", titleKey: "eventPreset_de_blizzard" },
    { id: "de-cold", type: "OTHER", titleKey: "eventPreset_de_coldwave" },
    { id: "de-eq", type: "EARTHQUAKE", titleKey: "eventPreset_de_earthquake_low" },
  ]),
  "jp-yokohama": withSecurity([
    { id: "jp-yk-eq", type: "EARTHQUAKE", titleKey: "eventPreset_jp_eq" },
    { id: "jp-yk-ty", type: "TYPHOON", titleKey: "eventPreset_jp_typhoon" },
    { id: "jp-yk-rain", type: "OTHER", titleKey: "eventPreset_jp_heavyrain" },
    { id: "jp-yk-tsu", type: "OTHER", titleKey: "eventPreset_jp_tsunami" },
    { id: "jp-yk-urban", type: "OTHER", titleKey: "eventPreset_jp_urban_flood" },
  ]),
  "jp-osaka": withSecurity([
    { id: "jp-os-eq", type: "EARTHQUAKE", titleKey: "eventPreset_jp_eq" },
    { id: "jp-os-ty", type: "TYPHOON", titleKey: "eventPreset_jp_typhoon" },
    { id: "jp-os-surge", type: "OTHER", titleKey: "eventPreset_jp_osaka_surge" },
    { id: "jp-os-rain", type: "OTHER", titleKey: "eventPreset_jp_heavyrain" },
    { id: "jp-os-nankai", type: "OTHER", titleKey: "eventPreset_jp_nankai" },
  ]),
  "jp-tsukuba": withSecurity([
    { id: "jp-ts-eq", type: "EARTHQUAKE", titleKey: "eventPreset_jp_eq" },
    { id: "jp-ts-tyrain", type: "TYPHOON", titleKey: "eventPreset_jp_tsukuba_typhoon_rain" },
    { id: "jp-ts-thunder", type: "OTHER", titleKey: "eventPreset_jp_thunderstorm" },
    { id: "jp-ts-tornado", type: "OTHER", titleKey: "eventPreset_jp_tornado" },
  ]),
  kr: withSecurity([
    { id: "kr-ty", type: "TYPHOON", titleKey: "eventPreset_kr_typhoon" },
    { id: "kr-flood", type: "OTHER", titleKey: "eventPreset_kr_flood" },
    { id: "kr-cold", type: "OTHER", titleKey: "eventPreset_kr_coldwave" },
    { id: "kr-snow", type: "OTHER", titleKey: "eventPreset_kr_blizzard" },
    { id: "kr-eq", type: "EARTHQUAKE", titleKey: "eventPreset_kr_eq_se" },
  ]),
  nl: withSecurity([
    { id: "nl-flood", type: "OTHER", titleKey: "eventPreset_nl_flood" },
    { id: "nl-surge", type: "OTHER", titleKey: "eventPreset_nl_surge" },
    { id: "nl-slr", type: "OTHER", titleKey: "eventPreset_nl_sea_level" },
    { id: "nl-storm", type: "OTHER", titleKey: "eventPreset_nl_storm" },
  ]),
  "us-az": withSecurity([
    { id: "us-az-heat", type: "OTHER", titleKey: "eventPreset_us_az_heat" },
    { id: "us-az-drought", type: "OTHER", titleKey: "eventPreset_us_az_drought" },
    { id: "us-az-fire", type: "FIRE", titleKey: "eventPreset_us_az_wildfire" },
    { id: "us-az-dust", type: "OTHER", titleKey: "eventPreset_us_az_dust" },
    { id: "us-az-monsoon", type: "OTHER", titleKey: "eventPreset_us_az_monsoon_ff" },
  ]),
  "us-ca": withSecurity([
    { id: "us-ca-eq", type: "EARTHQUAKE", titleKey: "eventPreset_us_ca_earthquake" },
    { id: "us-ca-fire", type: "FIRE", titleKey: "eventPreset_us_ca_wildfire" },
    { id: "us-ca-drought", type: "OTHER", titleKey: "eventPreset_us_ca_drought" },
    { id: "us-ca-ff", type: "OTHER", titleKey: "eventPreset_us_ca_flashflood" },
    { id: "us-ca-mud", type: "OTHER", titleKey: "eventPreset_us_ca_mudslide" },
    { id: "us-ca-tsu", type: "OTHER", titleKey: "eventPreset_us_ca_tsunami" },
  ]),
  "us-ma": withSecurity([
    { id: "us-ma-bliz", type: "OTHER", titleKey: "eventPreset_us_ma_blizzard" },
    { id: "us-ma-cold", type: "OTHER", titleKey: "eventPreset_us_ma_coldwave" },
    { id: "us-ma-noreaster", type: "OTHER", titleKey: "eventPreset_us_ma_noreaster" },
    { id: "us-ma-coastal", type: "OTHER", titleKey: "eventPreset_us_ma_coastal_flood" },
  ]),
  "us-tx": withSecurity([
    { id: "us-tx-hur", type: "TYPHOON", titleKey: "eventPreset_us_tx_hurricane" },
    { id: "us-tx-flood", type: "OTHER", titleKey: "eventPreset_us_tx_flood" },
    { id: "us-tx-tor", type: "OTHER", titleKey: "eventPreset_us_tx_tornado" },
    { id: "us-tx-heat", type: "OTHER", titleKey: "eventPreset_us_tx_heat" },
    { id: "us-tx-cold", type: "OTHER", titleKey: "eventPreset_us_tx_coldwave" },
    { id: "us-tx-drought", type: "OTHER", titleKey: "eventPreset_us_tx_drought" },
  ]),
  "us-wa": withSecurity([
    { id: "us-wa-eq", type: "EARTHQUAKE", titleKey: "eventPreset_us_wa_earthquake" },
    { id: "us-wa-volc", type: "OTHER", titleKey: "eventPreset_us_wa_volcano" },
    { id: "us-wa-tsu", type: "OTHER", titleKey: "eventPreset_us_wa_tsunami" },
    { id: "us-wa-flood", type: "OTHER", titleKey: "eventPreset_us_wa_flood" },
    { id: "us-wa-fire", type: "FIRE", titleKey: "eventPreset_us_wa_wildfire" },
  ]),
  "us-dc": withSecurity([
    { id: "us-dc-flood", type: "OTHER", titleKey: "eventPreset_us_dc_flood" },
    { id: "us-dc-trop", type: "OTHER", titleKey: "eventPreset_us_dc_tropical_remnant" },
    { id: "us-dc-heat", type: "OTHER", titleKey: "eventPreset_us_dc_heatwave" },
    { id: "us-dc-winter", type: "OTHER", titleKey: "eventPreset_us_dc_winterstorm" },
    { id: "us-dc-eq", type: "EARTHQUAKE", titleKey: "eventPreset_us_dc_earthquake" },
  ]),
};

export function eventPresetsForWorkArea(code: string | null | undefined): EventPresetRow[] {
  if (code && EVENT_PRESETS_BY_WORK_AREA[code]) return EVENT_PRESETS_BY_WORK_AREA[code];
  return EVENT_PRESETS_BY_WORK_AREA.tw;
}
