/** Regional disaster RSS + optional USGS box; merged with per–work-area overrides (seed `WorkArea.code`). */

export type DisasterNewsItem = {
  title: string;
  link: string;
  publishedAt: string;
  source: string;
  summary: string;
};

export type EarthquakeBox = {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  label: string;
};

export type RegionNewsConfig = {
  feeds: { source: string; url: string }[];
  earthquakes?: EarthquakeBox;
  keywordFilter?: RegExp;
};

export function googleNewsRssUrl(query: string, hl: string, gl: string, ceid: string): string {
  const u = new URL("https://news.google.com/rss/search");
  u.searchParams.set("q", query);
  u.searchParams.set("hl", hl);
  u.searchParams.set("gl", gl);
  u.searchParams.set("ceid", ceid);
  return u.toString();
}

/** Default by country (WorkArea.countryCode). */
export const REGION_NEWS: Record<string, RegionNewsConfig> = {
  tw: {
    feeds: [
      {
        source: "Google News Taiwan Disaster",
        url: googleNewsRssUrl(
          "台灣 (地震 OR 颱風 OR 豪雨 OR 淹水 OR 土石流 OR 乾旱 OR 缺水)",
          "zh-TW",
          "TW",
          "TW:zh-Hant",
        ),
      },
    ],
    earthquakes: {
      minLat: 21,
      maxLat: 26,
      minLon: 119,
      maxLon: 123,
      label: "USGS (Taiwan region)",
    },
    keywordFilter:
      /台灣|臺灣|taiwan|yilan|hualien|taitung|earthquake|颱風|豪雨|地震|淹水|土石流|乾旱/i,
  },
  us: {
    feeds: [
      {
        source: "Google News US Disaster",
        url: googleNewsRssUrl(
          "(United States OR USA) (earthquake OR hurricane OR wildfire OR flood OR tornado OR heat wave OR blizzard OR drought)",
          "en-US",
          "US",
          "US:en",
        ),
      },
    ],
    earthquakes: {
      minLat: 17,
      maxLat: 72,
      minLon: -179,
      maxLon: -60,
      label: "USGS (United States region)",
    },
  },
  de: {
    feeds: [
      {
        source: "Google News Germany Disaster",
        url: googleNewsRssUrl(
          "Deutschland (Erdbeben OR Unwetter OR Hochwasser OR Sturm OR Waldbrand OR Hagel OR Kältewelle)",
          "de",
          "DE",
          "DE:de",
        ),
      },
    ],
    earthquakes: {
      minLat: 47,
      maxLat: 55.5,
      minLon: 5.5,
      maxLon: 15.5,
      label: "USGS (Germany region)",
    },
  },
  jp: {
    feeds: [
      {
        source: "Google News Japan Disaster",
        url: googleNewsRssUrl(
          "日本 (地震 OR 台風 OR 豪雨 OR 噴火 OR 津波 OR 都市浸水 OR 高潮)",
          "ja",
          "JP",
          "JP:ja",
        ),
      },
    ],
    earthquakes: {
      minLat: 24,
      maxLat: 46.5,
      minLon: 122,
      maxLon: 154.5,
      label: "USGS (Japan region)",
    },
  },
  kr: {
    feeds: [
      {
        source: "Google News Korea Disaster",
        url: googleNewsRssUrl(
          "대한민국 (태풍 OR 폭우 OR 홍수 OR 한파 OR 폭설 OR 지진)",
          "ko",
          "KR",
          "KR:ko",
        ),
      },
    ],
    earthquakes: {
      minLat: 33,
      maxLat: 39,
      minLon: 124,
      maxLon: 132,
      label: "USGS (Korea region)",
    },
  },
  ca: {
    feeds: [
      {
        source: "Google News Canada Disaster",
        url: googleNewsRssUrl(
          "Canada (blizzard OR cold wave OR wildfire OR flood OR earthquake OR ice storm OR snowstorm)",
          "en-CA",
          "CA",
          "CA:en",
        ),
      },
    ],
    earthquakes: {
      minLat: 41,
      maxLat: 84,
      minLon: -141,
      maxLon: -52,
      label: "USGS (Canada region)",
    },
  },
  cn: {
    feeds: [
      {
        source: "Google News China Disaster",
        url: googleNewsRssUrl(
          "中国 (地震 OR 洪水 OR 台风 OR 干旱 OR 寒潮 OR 暴雨)",
          "zh-CN",
          "CN",
          "CN:zh-Hans",
        ),
      },
    ],
    earthquakes: {
      minLat: 18,
      maxLat: 54,
      minLon: 73,
      maxLon: 135,
      label: "USGS (China region)",
    },
  },
  nl: {
    feeds: [
      {
        source: "Google News Netherlands Disaster",
        url: googleNewsRssUrl(
          "Nederland (overstroming OR stormvloed OR zeespiegelstijging OR storm OR extreem weer)",
          "nl",
          "NL",
          "NL:nl",
        ),
      },
    ],
    earthquakes: {
      minLat: 50.7,
      maxLat: 53.7,
      minLon: 3.3,
      maxLon: 7.3,
      label: "USGS (Netherlands region)",
    },
  },
};

type NewsOverride = Partial<Pick<RegionNewsConfig, "feeds" | "earthquakes" | "keywordFilter">>;

/** Finer RSS / USGS than country defaults — keys = `WorkArea.code` from seed. */
export const WORK_AREA_NEWS_OVERRIDE: Record<string, NewsOverride> = {
  "de-muc": {
    feeds: [
      {
        source: "Google News Munich / Bavaria Weather",
        url: googleNewsRssUrl(
          "(München OR Bayern) (Hochwasser OR Starkregen OR Hagel OR Schneesturm OR Kältewelle OR Unwetter OR Sturm)",
          "de",
          "DE",
          "DE:de",
        ),
      },
    ],
    earthquakes: undefined,
    keywordFilter: undefined,
  },
  "jp-yokohama": {
    feeds: [
      {
        source: "Google News Yokohama / Kanagawa Disaster",
        url: googleNewsRssUrl(
          "(横浜 OR 神奈川) (地震 OR 台風 OR 豪雨 OR 津波 OR 浸水 OR 高潮)",
          "ja",
          "JP",
          "JP:ja",
        ),
      },
    ],
  },
  "jp-osaka": {
    feeds: [
      {
        source: "Google News Osaka Disaster",
        url: googleNewsRssUrl(
          "(大阪 OR 関西) (地震 OR 台風 OR 高潮 OR 浸水 OR 豪雨 OR 南海トラフ)",
          "ja",
          "JP",
          "JP:ja",
        ),
      },
    ],
  },
  "jp-tsukuba": {
    feeds: [
      {
        source: "Google News Tsukuba / Ibaraki Disaster",
        url: googleNewsRssUrl(
          "(つくば OR 茨城) (地震 OR 台風 OR 豪雨 OR 雷雨 OR 竜巻)",
          "ja",
          "JP",
          "JP:ja",
        ),
      },
    ],
  },
  "us-az": {
    feeds: [
      {
        source: "Google News Arizona Disaster",
        url: googleNewsRssUrl(
          "Arizona (extreme heat OR heat wave OR drought OR wildfire OR dust storm OR flash flood OR monsoon)",
          "en-US",
          "US",
          "US:en",
        ),
      },
    ],
    earthquakes: {
      minLat: 31.3,
      maxLat: 37.1,
      minLon: -115,
      maxLon: -109,
      label: "USGS (Arizona region)",
    },
  },
  "us-ca": {
    feeds: [
      {
        source: "Google News California Disaster",
        url: googleNewsRssUrl(
          "California (earthquake OR wildfire OR drought OR mudslide OR flash flood OR tsunami OR landslide)",
          "en-US",
          "US",
          "US:en",
        ),
      },
    ],
    earthquakes: {
      minLat: 32.5,
      maxLat: 42.1,
      minLon: -124.5,
      maxLon: -114,
      label: "USGS (California region)",
    },
  },
  "us-ma": {
    feeds: [
      {
        source: "Google News Massachusetts Disaster",
        url: googleNewsRssUrl(
          "Massachusetts (blizzard OR cold wave OR nor'easter OR coastal flood OR winter storm OR hurricane)",
          "en-US",
          "US",
          "US:en",
        ),
      },
    ],
    earthquakes: {
      minLat: 41.1,
      maxLat: 42.9,
      minLon: -73.6,
      maxLon: -69.9,
      label: "USGS (Massachusetts region)",
    },
  },
  "us-tx": {
    feeds: [
      {
        source: "Google News Texas Disaster",
        url: googleNewsRssUrl(
          "Texas (hurricane OR flood OR tornado OR heat wave OR cold snap OR drought OR wildfire)",
          "en-US",
          "US",
          "US:en",
        ),
      },
    ],
    earthquakes: {
      minLat: 25.8,
      maxLat: 36.5,
      minLon: -106.7,
      maxLon: -93.5,
      label: "USGS (Texas region)",
    },
  },
  "us-wa": {
    feeds: [
      {
        source: "Google News Washington State Disaster",
        url: googleNewsRssUrl(
          "Washington state (earthquake OR volcano OR tsunami OR flood OR wildfire OR Cascadia)",
          "en-US",
          "US",
          "US:en",
        ),
      },
    ],
    earthquakes: {
      minLat: 45.5,
      maxLat: 49.1,
      minLon: -124.8,
      maxLon: -116.9,
      label: "USGS (Washington state region)",
    },
  },
  "us-dc": {
    feeds: [
      {
        source: "Google News DC Metro Disaster",
        url: googleNewsRssUrl(
          "(Washington DC OR DMV OR mid-Atlantic) (flash flood OR tropical storm OR heat wave OR winter storm OR earthquake)",
          "en-US",
          "US",
          "US:en",
        ),
      },
    ],
    earthquakes: {
      minLat: 37.7,
      maxLat: 39.2,
      minLon: -77.4,
      maxLon: -76.2,
      label: "USGS (DC metro region)",
    },
  },
};

export function mergeRegionNewsConfig(
  workAreaCode: string | null,
  countryCode: string,
): RegionNewsConfig {
  const cc = countryCode.toLowerCase();
  const base = REGION_NEWS[cc] ?? REGION_NEWS.tw;
  const ov = workAreaCode ? WORK_AREA_NEWS_OVERRIDE[workAreaCode] : undefined;
  if (!ov) return base;
  return {
    feeds: ov.feeds ?? base.feeds,
    earthquakes: ov.earthquakes !== undefined ? ov.earthquakes : base.earthquakes,
    keywordFilter: ov.keywordFilter !== undefined ? ov.keywordFilter : base.keywordFilter,
  };
}

export function disasterNewsCacheKey(workAreaCode: string | null, countryCode: string): string {
  const cc = countryCode.toLowerCase();
  if (workAreaCode && WORK_AREA_NEWS_OVERRIDE[workAreaCode]) return workAreaCode;
  if (REGION_NEWS[cc]) return cc;
  return "tw";
}
