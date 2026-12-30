const axios = require("axios");
const config = require("./device");
const sha256 = require("./hash");
const jwt = require("jsonwebtoken");


// ✅ ADD KEEP ALIVE (SPEED BOOST)
const http = require('http');
const https = require("https");

const { getMQTTWeather: getWeather } = require('./mqtt');

const {
    getSolarmanStationHistoryRange
} = require("./solarman");

// const {
//     getSolarmanBuildings,
//     getSolarmanDevices,
//     getSolarmanDeviceHistory,
//     getSolarmanPgtFrameHistory
// } = require('./solarman');

const db = require("./db");

const {
    checkInverter
} = require("./alertService");

const axiosInstance = axios.create({
    httpAgent: new http.Agent({ keepAlive: true }),
    httpsAgent: new https.Agent({ keepAlive: true }),
      timeout: 60000,
});

// ================= YESTERDAY CACHE =================

let YESTERDAY_CACHE = {};
const YESTERDAY_CACHE_DURATION = 86400000; // 24 hrs

// Prevent duplicate yesterday API requests
let YESTERDAY_PROMISES = {};


// ================= DEVICE CACHE =================

let DEVICE_CACHE = {};
const DEVICE_CACHE_DURATION = 300000; // 5 mins

// Prevent duplicate device API requests
let DEVICE_PROMISES = {};



// ================= MAIN CACHE =================

let CACHE = null;
let CACHE_TIME = 0;
const CACHE_DURATION = 60000;

// ✅ ADD CACHE LOCK
let CACHE_PROMISE = null;

// ================= TODAY GENERATION CACHE =================
// Preserve last valid daily generation while inverter is offline




// ================= TOKEN CACHE =================

let TOKEN = null;
let TOKEN_TIME = 0;
const TOKEN_DURATION = 3600 * 1000;

let TOKEN_PROMISE = null;

async function getToken() {

    if (
        TOKEN &&
        Date.now() - TOKEN_TIME < TOKEN_DURATION
    ) {
        return TOKEN;
    }

    // Already token request running — reuse it
    if (TOKEN_PROMISE) {
        return TOKEN_PROMISE;
    }

    TOKEN_PROMISE = (async () => {
        try {
            const res = await axiosInstance.post(
                `${config.BASE_URL}/v1.0/account/token`,
                {
                    appSecret: config.APP_SECRET,
                    email: config.EMAIL,
                    password: sha256(config.PASSWORD),
                    countryCode: "91"
                },
                {
                    params: {
                        appId: config.APP_ID
                    }
                }
            );

            TOKEN = res.data.accessToken;
            TOKEN_TIME = Date.now();

            return TOKEN;

        } finally {
            TOKEN_PROMISE = null;
        }
    })();

    return TOKEN_PROMISE;
}

// ================= DEYE API HELPER =================

async function api(endpoint, params = {}) {
    const token = await getToken();

    const res = await axiosInstance.post(
        `${config.BASE_URL}${endpoint}`,
        params,
        {
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json"
            }
        }
    );

    return res.data;
}
// ================= GET STATIONS =================

async function getStations() {
  try {

    const data = await api(
      "/v1.0/station/list",
      { page: 1, size: 100 }
    );

    return data.stationList || [];

  } catch (err) {

    console.log("Stations failed, using cache");

    return CACHE?.sub || []; // 🔥 fallback

  }
}
// ================= GET DEVICES =================

async function getDevices(stationId) {

    const key = String(stationId);

    // 1. CHECK CACHE
    if (
        DEVICE_CACHE[key] &&
        Date.now() - DEVICE_CACHE[key].time < DEVICE_CACHE_DURATION
    ) {
        return DEVICE_CACHE[key].data;
    }

    // 2. CHECK ALREADY RUNNING REQUEST
    if (DEVICE_PROMISES[key]) {
        return DEVICE_PROMISES[key];
    }

    // 3. CREATE ONE API REQUEST
    DEVICE_PROMISES[key] = (async () => {

        try {

            const data = await api(
                "/v1.0/station/device",
                {
                    page: 1,
                    size: 100,
                    stationIds: [Number(stationId)]
                }
            );

            const devices = data.deviceListItems || [];

            // 4. UPDATE CACHE
            DEVICE_CACHE[key] = {
                data: devices,
                time: Date.now()
            };

            return devices;

        } finally {

            // 5. RELEASE REQUEST LOCK
            delete DEVICE_PROMISES[key];

        }

    })();

    return DEVICE_PROMISES[key];
}

// ================= GET LATEST =================

async function getLatest(deviceSn) {

    const data =
        await api(
            "/v1.0/device/latest",
            {
                deviceList: [String(deviceSn)]
            }
        );

    const latest =
        data.deviceDataList?.[0] || null;

        
   

    return latest;
}


function getISTDate(daysOffset = 0) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(new Date());

    const year = Number(parts.find(p => p.type === "year").value);
    const month = Number(parts.find(p => p.type === "month").value);
    const day = Number(parts.find(p => p.type === "day").value);

    const date = new Date(Date.UTC(year, month - 1, day));
    date.setUTCDate(date.getUTCDate() + daysOffset);

    return date.toISOString().split("T")[0];
}


async function getYesterday(stationId) {

    const date = getISTDate(-1);
    const cached = YESTERDAY_CACHE[stationId];

    // 1. CHECK CACHE
    if (
        cached &&
        cached.date === date &&
        Date.now() - cached.time < YESTERDAY_CACHE_DURATION
    ) {
        return cached.value;
    }

    // 2. UNIQUE REQUEST KEY
    const promiseKey = `${stationId}_${date}`;

    // 3. REUSE RUNNING REQUEST
    if (YESTERDAY_PROMISES[promiseKey]) {
        return YESTERDAY_PROMISES[promiseKey];
    }

    // 4. CREATE ONE REQUEST
    YESTERDAY_PROMISES[promiseKey] = (async () => {

        try {

            const devices = await getDevices(stationId);

            const inverters = devices.filter(d =>
                d.deviceType === "INVERTER" ||
                d.deviceType === "INV" ||
                d.deviceType === 1
            );

            if (!inverters.length) return 0;

          const results = await mapWithConcurrency(
    inverters,
    4,
    async (inv) =>
        api("/v1.0/device/history", {
            deviceSn: String(inv.deviceSn),
            startAt: date,
            endAt: date,
            granularity: 1,
            measurePoints: ["DailyActiveProduction"]
        })
);

            let totalYesterday = 0;

            for (const result of results) {

              const dataList = (result.dataList || [])
    .sort((a, b) => Number(a.time) - Number(b.time));

let lastReading = null;

for (let i = dataList.length - 1; i >= 0; i--) {
    const item = dataList[i];

    if (
        item.itemList?.some(
            d => d.key === "DailyActiveProduction"
        )
    ) {
        lastReading = item;
        break;
    }
}

                if (!lastReading) {
                    throw new Error("Yesterday inverter history missing");
                }

                const value = Number(
                    lastReading.itemList.find(
                        d => d.key === "DailyActiveProduction"
                    ).value
                );

                if (!Number.isFinite(value)) {
                    throw new Error("Invalid yesterday production value");
                }

                totalYesterday += value;
            }

            totalYesterday = Number(totalYesterday.toFixed(1));

            YESTERDAY_CACHE[stationId] = {
                date,
                value: totalYesterday,
                time: Date.now()
            };

            return totalYesterday;

        } catch (err) {

            console.error(
                "Yesterday production error:",
                stationId,
                err.message
            );

            return cached?.value ?? 0;

        } finally {

            // 5. RELEASE REQUEST LOCK
            delete YESTERDAY_PROMISES[promiseKey];

        }

    })();

    return YESTERDAY_PROMISES[promiseKey];
}


// ================= BUILDING =================
async function getBuilding(station) {

  try {

    const [devicesResult, yesterdayResult] = await Promise.allSettled([
  getDevices(station.id),
  getYesterday(station.id)
]);

const devices =
  devicesResult.status === "fulfilled"
    ? devicesResult.value
    : [];

const yesterday =
  yesterdayResult.status === "fulfilled"
    ? yesterdayResult.value
    : 0;

if (devicesResult.status === "rejected") {
  console.log(
    `❌ DEVICE API FAILED: ${station.name}`,
    devicesResult.reason?.message || devicesResult.reason
  );
}

if (yesterdayResult.status === "rejected") {
  console.log(
    `⚠️ YESTERDAY API FAILED: ${station.name}`,
    yesterdayResult.reason?.message || yesterdayResult.reason
  );
}

    const inverters = devices.filter(d =>
      d.deviceType === "INVERTER" ||
      d.deviceType === "INV" ||
      d.deviceType === 1
    );

    let mpptData = {};
    let today = 0;
    let total = 0;
    let currentPower = 0;

    let deviceStatus = "OFFLINE";
    let totalMPPTPower = 0;

// ================= FETCH INVERTER LATEST DATA WITH LIMITED CONCURRENCY =================
const latestResults = await mapWithConcurrency(
    inverters,
    4,
    async (inv) => {
        try {
            const value = await getLatest(inv.deviceSn);

            return {
                status: "fulfilled",
                value
            };
        } catch (reason) {
            return {
                status: "rejected",
                reason
            };
        }
    }
);
      for (let i = 0; i < inverters.length; i++) {

 const result = latestResults[i];

const latest =
  result.status === "fulfilled"
    ? result.value
    : null;

if (result.status === "rejected") {
  console.log(
    `❌ LATEST API FAILED: ${station.name} | INV-${i + 1}`,
    result.reason?.message || result.reason
  );
}

  // =====================================================
// INVERTER ALERT CHECK
// =====================================================

checkInverter({

    stationId: station.id,

    buildingName:
        station.name,

   campus:
    String(station.name).toUpperCase().includes("NLCIL")
        ? "NLCIL"
        : String(station.name).toUpperCase().includes("NLCIC")
            ? "NLCIC"
            : String(station.name).toUpperCase().includes("NTPL")
                ? "NTPL"
                : (
    String(station.name).toUpperCase().includes("NUPPL") ||
    String(station.name).toUpperCase().includes("NUPL")
  )
                    ? "NUPPL"
                    : String(station.name).toUpperCase().includes("BTPS")
                        ? "BTPS"
                        : "OTHERS",

    inverterName:
        `INV-${i + 1}`,

    deviceSn:
        String(inverters[i].deviceSn),

    latest

});

  // =====================================================
  // CHECK LATEST INVERTER DATA FRESHNESS
  // Deye collectionTime is Unix timestamp in seconds
  // =====================================================

  const collectionTime =
    Number(latest?.collectionTime || 0);

  const nowSeconds =
    Math.floor(Date.now() / 1000);

  const dataAge =
    nowSeconds - collectionTime;

  // 2 minutes tolerance
  const isStale =
    collectionTime === 0 ||
    dataAge > 480;

// =====================================================
// TODAY GENERATION - DIRECT DEYE API VALUE
// NO OLD GENERATION CACHE
// =====================================================

const todayDate = getISTDate(0);

const latestData = new Map();

for (const item of latest?.dataList || []) {
    if (!latestData.has(item.key)) {
        latestData.set(item.key, item.value);
    }
}

const dailyProductionRaw = latestData.get("DailyActiveProduction");

const dailyProductionValue = Number(
    dailyProductionRaw
);

let collectionDateIST = null;

if (collectionTime > 0) {
    collectionDateIST = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date(collectionTime * 1000));
}

if (
    collectionDateIST === todayDate &&
   dailyProductionRaw !== undefined &&
dailyProductionRaw !== null &&
    Number.isFinite(dailyProductionValue)
) {
    today += dailyProductionValue;
} else {
   
}


// =====================================================
// CUMULATIVE
// OFFLINE-ஆ இருந்தாலும் LAST AVAILABLE VALUE காட்ட வேண்டும்
// =====================================================

total += Number(
    latestData.get("TotalActiveProduction") || 0
);

  // =====================================================
  // IF DATA IS STALE
  // DON'T USE OLD INVERTER VALUES
  // =====================================================

  if (isStale) {



    // Do NOT calculate:
    // today
    // currentPower
    // MPPT

    continue;
  }


  // =====================================================
  // DATA IS FRESH → REAL STATUS
  // =====================================================

  if (latest?.deviceState === 3) {

    deviceStatus = "ALERT";

  }
  else if (latest?.deviceState === 1) {

    deviceStatus = "ONLINE";

  }
  else {

    deviceStatus = "OFFLINE";

  }


  // =====================================================
  // MPPT
  // =====================================================

  for (let pv = 1; pv <= 8; pv++) {

  const voltage = Number(
    latestData.get(`DCVoltagePV${pv}`) || 0
);
    const current = Number(
    latestData.get(`DCCurrentPV${pv}`) || 0
);

    const power = voltage * current;

    if (voltage > 0 || current > 0) {

      mpptData[`inv${i + 1}_pv${pv}`] = {
        voltage,
        current,
        power: Number(power.toFixed(1))
      };

      totalMPPTPower += power;
    }
  }


 

 


  // =====================================================
  // LIVE POWER
  // =====================================================

  const powerRaw = Number(
    latestData.get("TotalActiveACOutputPower") || 0
);

  currentPower += powerRaw / 1000;

}

    

    // ================= CAMPUS FIND =================

    let campus = "OTHERS";

    const upperName = station.name.toUpperCase();

    if (upperName.includes("NLCIL")) {

      campus = "NLCIL";

    }
    else if (upperName.includes("NLCIC")) {

      campus = "NLCIC";

    }
    else if (upperName.includes("NTPL")) {

      campus = "NTPL";

    }
   else if (
    upperName.includes("NUPPL") ||
    upperName.includes("NUPL")
) {

    campus = "NUPPL";

}
    else if (upperName.includes("BTPS")) {

      campus = "BTPS";

    }

    return {

      id: station.id,

      stationId: station.id,   // 👈 NEW

      campus,                  // 👈 NEW

      name: station.name,

      status: deviceStatus,

      today: Number(today.toFixed(1)),

      yesterday,

      total: Number(total.toFixed(1)),

      currentPower: Number(currentPower.toFixed(1)),

     mpptTotalPower: Number(totalMPPTPower.toFixed(1)),

      mppt: mpptData

    };

  }
  catch (err) {

    console.log("Building error:", err.message);

    return {

      id: station.id,

      stationId: station.id,

      campus: "OTHERS",

      name: station.name,

      status: "OFFLINE",

      today: 0,

      yesterday: 0,

      total: 0,

      currentPower: 0,

      mpptTotalPower: 0,

      mppt: {}

    };

  }

}

// ============================================
// PERFORMANCE: LIMITED CONCURRENCY
// ============================================

async function mapWithConcurrency(items, limit, asyncFn) {

    const results = new Array(items.length);
    let currentIndex = 0;

    async function worker() {

        while (true) {

            const index = currentIndex++;

            if (index >= items.length) {
                break;
            }

            results[index] = await asyncFn(items[index], index);
        }
    }

    const workerCount = Math.min(limit, items.length);

    await Promise.all(
        Array.from(
            { length: workerCount },
            () => worker()
        )
    );

    return results;
}

// ================= MAIN BUILDING =================

async function getMainBuildingData() {

try{

if(
CACHE &&
Date.now() - CACHE_TIME < CACHE_DURATION
)
return CACHE.main;


// ✅ ADD CACHE LOCK
if(CACHE_PROMISE)
return CACHE_PROMISE;


CACHE_PROMISE = (async()=>{



const stations =
await getStations();

const buildings =
    await mapWithConcurrency(
        stations,
        4,
        async (station) => getBuilding(station)
    );
let totalToday=0;
let totalYesterday=0;
let totalLifetime=0;

buildings.forEach(b=>{

totalToday+=b.today;
totalYesterday+=b.yesterday;
totalLifetime+=b.total;

});

CACHE={
main:{
name:"NLC CAMPUS",
today:Number(totalToday.toFixed(1)),
yesterday:Number(totalYesterday.toFixed(1)),
total:Number(totalLifetime.toFixed(1))
},
sub:buildings
};

CACHE_TIME=Date.now();

// ✅ RELEASE LOCK
CACHE_PROMISE=null;

return CACHE.main;

})();

return CACHE_PROMISE;

}catch(err){



CACHE_PROMISE=null;

return {
name:"NLC CAMPUS",
today:0,
yesterday:0,
total:0
};

}

}


// ================= SUB BUILDINGS =================

async function getSubBuildings(){

if(
CACHE &&
Date.now() - CACHE_TIME < CACHE_DURATION
)
return CACHE.sub;

await getMainBuildingData();

return CACHE.sub;

}




// ================= GRAPH =================
async function getGraph(type, stationId, date) {

  try {

    const devices = await getDevices(stationId);

    // ✅ INCLUDE ALL POSSIBLE INVERTERS
    const inverters = devices.filter(d =>
      d.deviceType === "INVERTER" ||
      d.deviceType === "INV" ||
      d.deviceType === 1
    );

    

    if (!inverters.length) return [];

    const now = new Date();

    let startAt, endAt, granularity;
    let measurePoint;

    // ================= TODAY =================
    if (type === "today") {
      startAt = now.toISOString().split("T")[0];
      endAt = startAt;
      granularity = 1;
      measurePoint = "TotalActiveACOutputPower";
    }

    // ================= YESTERDAY =================
    else if (type === "yesterday") {
      const y = new Date();
      y.setDate(now.getDate() - 1);

      startAt = y.toISOString().split("T")[0];
      endAt = startAt;
      granularity = 1;
      measurePoint = "TotalActiveACOutputPower";
    }

    // ================= CUSTOM =================
    else if (type === "custom") {
      startAt = date;
      endAt = date;
      granularity = 1;
      measurePoint = "TotalActiveACOutputPower";
    }

    // ================= MONTH =================
    else {
      const firstDay = new Date(
        now.getFullYear(),
        now.getMonth(),
        1
      );

      startAt = firstDay.toISOString().split("T")[0];
      endAt = now.toISOString().split("T")[0];
      granularity = 2;
      measurePoint = "DailyActiveProduction";
    }

    // 🔥 TIME BASED SUM (VERY IMPORTANT)
    let timeMap = {};

    // ================= FETCH ALL INVERTER HISTORY IN PARALLEL =================
// ================= FETCH INVERTER HISTORY WITH LIMITED CONCURRENCY =================
const historyResults = await mapWithConcurrency(
    inverters,
    4,
    async (inv) =>
        api(
            "/v1.0/device/history",
            {
                deviceSn: String(inv.deviceSn),
                startAt,
                endAt,
                granularity,
                measurePoints: [measurePoint]
            }
        )
);

// ================= PROCESS ALL INVERTER RESULTS =================
for (const result of historyResults) {

  const raw = result.dataList || [];

  raw.forEach(item => {

    const time =
      new Date(Number(item.time) * 1000).toISOString();

    const obj =
      item.itemList?.find(i => i.key === measurePoint);

    const power = Number(obj?.value || 0);

    // 🔥 SAME TIME → ADD ALL INVERTERS
    if (!timeMap[time]) {
      timeMap[time] = 0;
    }

    timeMap[time] += power;
  });
}

    // 🔥 FINAL DATA
    const allData = Object.keys(timeMap).map(time => ({
      time,
      power: timeMap[time]
    }));

    // 🔥 REAL PEAK (ALL INVERTERS COMBINED)
    const maxPower = Math.max(...Object.values(timeMap));

    

    return allData;

  } catch (err) {
    console.log("Graph error:", err.message);
    return [];
  }
}

const NLCIL_BUILDING_GROUPS = {
    TA_BUILDING: [
        61858673, // Library
        61858735, // Education Building
        62198105, // Girls High School INV 1
        62198134, // Girls High School INV 2
        62213587, // Boys High School INV 1
        62213591  // Boys High School INV 2
    ],

    LDC: [
        61862281, // L&DC Main Building INV 2
        62265952, // L&DC Main Building INV 1
        62834914, // Block 20 INV 1
        62845058, // Block 20 INV 2
        61890172, // PSTC Building
        62845062  // WTP Filter Bed
    ],

    NNTPS: [
        62249620, // Softening Plant
        62847440, // Brine Pit
        62847486, // DM Plant INV 1
        62847506, // DM Plant INV 2
        62847531, // Salt Storage
        62847553, // Service Building
        62847577  // WCTP Store
    ],

    TPS1_EXP: [
        61877114, // TPS2 EXP Switch Yard
        61958164, // TPS1 EXP Canteen
        61987689, // Screen House A
        61987940, // Screen House B
        61996683, // Ash Handling
        62172989, // Switch Yard Building INV 1
        62173001, // Switch Yard Building INV 2
        62847670, // TPS2 Canteen
        62847721, // TPS2 AO Building
        62847751, // CWPH Stage 2 INV 1
        62876716, // CWPH Stage 2 INV 2
        62903850  // TPS2 EXP AO Building
    ]
};
const NLCIL_USERS = {
    "tabuilding@gmail.com": {
        password: "tabuilding",
        group: "TA_BUILDING"
    },

    "ldc@gmail.com": {
        password: "ldc",
        group: "LDC"
    },

    "nntps@gmail.com": {
        password: "nntps",
        group: "NNTPS"
    },

    "tpsexp@gmail.com": {
        password: "tpsexp",
        group: "TPS1_EXP"
    }
};
function login(username, password) {

    username = String(username || "").trim().toLowerCase();

    const JWT_SECRET = process.env.JWT_SECRET || "mysecret";

    // EXISTING ADMIN LOGIN
    if (
        username === "sun@gmail.com" &&
        password === "123456"
    ) {
        return jwt.sign(
            {
                username,
                email: username,
                role: "admin",
                group: "ALL",
                allowedStationIds: []
            },
            JWT_SECRET,
            { expiresIn: "1d" }
        );
    }

    // NLCIL BUILDING LOGIN
    const user = NLCIL_USERS[username];

    if (!user || user.password !== password) {
        throw new Error("Invalid username or password");
    }

    return jwt.sign(
        {
            username,
            role: "building",
            campus: "NLCIL",
            group: user.group,
            allowedStationIds: NLCIL_BUILDING_GROUPS[user.group]
        },
        JWT_SECRET,
        { expiresIn: "1d" }
    );
}


// ================= BACKGROUND CACHE REFRESH =================

setInterval(async ()=>{

try{

await getMainBuildingData();



}catch(err){

console.log("Background refresh error:", err.message);

}

},60000);




// ================= LAST 10 DAYS =================
async function getLast10DaysData(stationId) {
  try {

    const today = new Date();
    const dates = [];

    for (let i = 9; i >= 0; i--) {
      const d = new Date();
      d.setDate(today.getDate() - i);

      dates.push(d.toISOString().split("T")[0]);
    }

    const result = await api(
      "/v1.0/station/history",
      {
        stationId: Number(stationId),
        startAt: dates[0],
        endAt: dates[dates.length - 1],
        granularity: 2
      }
    );

    const raw = result.stationDataItems || [];

    return raw.map(item => ({
      date: item.time,
      value: Number(item.generationValue || 0)
    }));

  } catch (err) {
    console.log("Last10 error:", err.message);
    return [];
  }
}

// ============================================
// NLCIL DEYE + SOLARMAN BUILDING MAPPING
// SCREEN HOUSE A & B EXCLUDED
// ============================================

const NLCIL_SOLARMAN_MAPPING = {

    // CWPH - Both Deye inverters share one Solarman station
    62847751: {
        solarmanId: 66304461,
        deyeStart: "2026-10-24"
    },

    62876716: {
        solarmanId: 66304461,
        deyeStart: "2026-11-05"
    },

    // CANTEEN
    62847670: {
        solarmanId: 66298164,
        deyeStart: "2026-10-24"
    },

    // L&DC BLOCK 20 INV-2
    62845058: {
        solarmanId: 66216645,
        deyeStart: "2026-10-26"
    },

    // SERVICE BUILDING
    62847553: {
        solarmanId: 66190501,
        deyeStart: "2026-10-26"
    },

    // WCTP STORE
    62847577: {
        solarmanId: 66190387,
        deyeStart: "2026-10-27"
    },

    // SALT STORAGE
    62847531: {
        solarmanId: 66190379,
        deyeStart: "2026-10-24"
    },

    // BRINE PIT
    62847440: {
        solarmanId: 66190371,
        deyeStart: "2026-10-24"
    },

    // TPS-2 AO BUILDING
    62847721: {
        solarmanId: 66073004,
        deyeStart: "2026-10-27"
    },

    // TPS-2 EXPANSION AO BUILDING
    62903850: {
        solarmanId: 65599808,
        deyeStart: "2026-11-04"
    },

    // L&DC BLOCK 20 INV-1
    62834914: {
        solarmanId: 65598590,
        deyeStart: "2026-10-23"
    },

    // DM PLANT INV-1
    62847486: {
        solarmanId: 65589916,
        deyeStart: "2026-10-26"
    },

    // DM PLANT INV-2
    62847506: {
        solarmanId: 65589786,
        deyeStart: "2026-10-26"
    },

    // WTP FILTER BED
    62845062: {
        solarmanId: 65588853,
        deyeStart: "2026-10-26"
    }

};

// ================= REPORT DATE RANGE =================

async function getDeyeReportData(stationId, fromDate, toDate){

    try {

        

        let allItems = [];

        let currentStart = new Date(fromDate);
        const finalEnd = new Date(toDate);

        while (currentStart <= finalEnd) {

            let currentEnd = new Date(currentStart);

            // Maximum 31 days
            currentEnd.setDate(currentEnd.getDate() + 30);

            if (currentEnd > finalEnd) {
                currentEnd = new Date(finalEnd);
            }

            const startStr = currentStart.toISOString().split("T")[0];
            const endStr = currentEnd.toISOString().split("T")[0];

         
            const result = await api(
                "/v1.0/station/history",
                {
                    stationId: Number(stationId),
                    startAt: startStr,
                    endAt: endStr,
                    granularity: 2
                }
            );

         

            if (Array.isArray(result.stationDataItems)) {
                allItems.push(...result.stationDataItems);
            }

            currentStart = new Date(currentEnd);
            currentStart.setDate(currentStart.getDate() + 1);

        }

      

        // ================= CREATE LOOKUP =================

        const reportMap = {};

        allItems.forEach(item => {

            const dateKey =
                `${item.year}-${String(item.month).padStart(2, "0")}-${String(item.day).padStart(2, "0")}`;

            reportMap[dateKey] = {

                generation: Number(item.generationValue || 0),

                consumption: Number(item.consumptionValue || 0),

                revenue: Number(item.revenue || 0),

                co2: Number(item.co2Reduction || 0)

            };

        });

        // ================= FINAL REPORT =================

        const report = [];

        let current = new Date(fromDate);
        const end = new Date(toDate);

        while (current <= end) {

            const dateKey = current.toISOString().split("T")[0];

            report.push({

                date: dateKey,

                generation: reportMap[dateKey]?.generation ?? 0,

                consumption: reportMap[dateKey]?.consumption ?? 0,

                revenue: reportMap[dateKey]?.revenue ?? 0,

                co2: reportMap[dateKey]?.co2 ?? 0

            });

            current.setDate(current.getDate() + 1);

        }

       

        return report;

    }
    catch (err) {

        console.log("Report API Error :", err);

        return [];

    }

}

// ============================================
// COMBINED SOLARMAN + DEYE REPORT
// ============================================

async function getReportData(
    stationId,
    fromDate,
    toDate
) {

    try {

        const mapping =
            NLCIL_SOLARMAN_MAPPING[String(stationId)];

        // Other buildings: existing Deye report
        if (!mapping) {

            return await getDeyeReportData(
                stationId,
                fromDate,
                toDate
            );

        }

        const {
            solarmanId,
            deyeStart
        } = mapping;

        console.log("=================================");
        console.log("COMBINED BUILDING REPORT");
        console.log("DEYE ID:", stationId);
        console.log("SOLARMAN ID:", solarmanId);
        console.log("DEYE START:", deyeStart);
        console.log("USER FROM:", fromDate);
        console.log("USER TO:", toDate);
        console.log("=================================");


        // ========================================
        // 1. SOLARMAN HISTORICAL DATA
        // BEFORE DEYE START DATE
        // ========================================

        let solarmanData = [];

        if (fromDate < deyeStart) {

            const solarmanHistory =
                await getSolarmanStationHistoryRange(
                    solarmanId,
                    deyeStart,
                    "2026-01-01"
                );

            solarmanData =
                (solarmanHistory.data || [])
                    .filter(item =>

                        item.date >= fromDate &&
                        item.date < deyeStart &&
                        item.date <= toDate

                    )
                    .map(item => ({

                        date: item.date,

                        generation:
                            Number(item.generation || 0),

                        source: "SOLARMAN"

                    }));

        }


        // ========================================
        // 2. DEYE DATA
        // FROM DEYE START DATE
        // ========================================

        let deyeData = [];

        const deyeFromDate =
            fromDate > deyeStart
                ? fromDate
                : deyeStart;

        if (toDate >= deyeStart) {

            deyeData =
                await getDeyeReportData(
                    stationId,
                    deyeFromDate,
                    toDate
                );

            deyeData =
                deyeData.map(item => ({

                    ...item,

                    generation:
                        Number(item.generation || 0),

                    source: "DEYE"

                }));

        }


        // ========================================
        // 3. MERGE BOTH SOURCES
        // ========================================

        const combinedMap = new Map();

        solarmanData.forEach(item => {

            combinedMap.set(
                item.date,
                item
            );

        });

        // Deye takes priority from its start date
        deyeData.forEach(item => {

            combinedMap.set(
                item.date,
                item
            );

        });


        // ========================================
        // 4. CREATE CONTINUOUS DATE REPORT
        // ========================================

        const finalReport = [];

        let current = new Date(
            `${fromDate}T00:00:00Z`
        );

        const end = new Date(
            `${toDate}T00:00:00Z`
        );

        while (current <= end) {

            const date =
                current.toISOString().slice(0, 10);

            const item =
                combinedMap.get(date);

            finalReport.push({

                date,

                generation:
                    Number(
                        item?.generation || 0
                    ),

                source:
                    item?.source || "NO_DATA"

            });

            current.setUTCDate(
                current.getUTCDate() + 1
            );

        }


        // ========================================
        // 5. TOTAL GENERATION
        // ========================================

        const totalGeneration =
            finalReport.reduce(
                (sum, item) =>
                    sum + Number(item.generation || 0),
                0
            );


        console.log("SOLARMAN RECORDS:", solarmanData.length);
        console.log("DEYE RECORDS:", deyeData.length);
        console.log("COMBINED TOTAL:", totalGeneration);


        return finalReport;

    }
    catch (error) {

        console.error(
            "COMBINED REPORT ERROR:",
            error.response?.data || error.message
        );

        throw error;

    }

}


// =====================================================
// CAMPUS CONSOLIDATED GENERATION REPORT
// GENERATION + LIVE STATUS + INSTALLED CAPACITY
// NO PGT API
// =====================================================

async function getCampusReport(campus, fromDate, toDate) {

    try {

        const selectedCampus = String(campus)
            .trim()
            .toUpperCase();

        // 1. GET LIVE BUILDINGS
        const buildings = await getSubBuildings();

        // 2. FILTER SELECTED CAMPUS
        const campusBuildings = buildings.filter(
            building =>
                String(building.campus || "")
                    .trim()
                    .toUpperCase() === selectedCampus
        );

        if (!campusBuildings.length) {
            throw new Error(
                `No buildings found for ${selectedCampus}`
            );
        }

        // 3. GET REPORT FOR EACH BUILDING
            const buildingReports = await mapWithConcurrency(
    campusBuildings,
    4,
    async (building) => {

                const stationId =
                    building.stationId || building.id;

                const buildingName =
                    building.name ||
                    building.buildingName ||
                    "-";

                // ---------------------------------
                // INSTALLED DC CAPACITY
                // ---------------------------------

                let installedDcCapacity = null;

                if (selectedCampus === "NLCIL") {

                    installedDcCapacity =
                        getInstalledDcCapacity(buildingName);

                }
                else if (selectedCampus === "NUPPL") {

                    installedDcCapacity =
                        getNUPPLInstalledDcCapacity(buildingName);

                }
                else if (selectedCampus === "NTPL") {

                    installedDcCapacity =
                        getNTPLInstalledDcCapacity(buildingName);

                }
                else if (selectedCampus === "BTPS") {

                    installedDcCapacity =
                        getBTPSInstalledDcCapacity(buildingName);

                }

                // ---------------------------------
                // LIVE SYSTEM STATUS
                // ---------------------------------

                const status = String(
                    building.status || "UNKNOWN"
                ).trim().toUpperCase();

                try {

                    // ---------------------------------
                    // GENERATION DATE RANGE
                    // ---------------------------------

                    const report = await getReportData(
                        stationId,
                        fromDate,
                        toDate
                    );

                    if (!Array.isArray(report)) {
                        throw new Error(
                            `Invalid report data for ${buildingName}`
                        );
                    }

                    const totalGeneration = report.reduce(
                        (total, item) =>
                            total +
                            Number(item?.generation || 0),
                        0
                    );

                    return {

                        buildingName,

                        stationId,

                        generation: Number(
                            totalGeneration.toFixed(2)
                        ),

                        status,

                        installedDcCapacity:
                            installedDcCapacity !== null &&
                            installedDcCapacity !== undefined
                                ? Number(installedDcCapacity)
                                : null

                    };

                }
                catch (err) {

                    console.error(
                        "BUILDING REPORT ERROR:",
                        buildingName,
                        err.message
                    );

                    return {

                        buildingName,

                        stationId,

                        generation: 0,

                        status,

                        installedDcCapacity:
                            installedDcCapacity !== null &&
                            installedDcCapacity !== undefined
                                ? Number(installedDcCapacity)
                                : null,

                        reportError: true

                    };

                }

               }
);

        // 4. CAMPUS TOTAL GENERATION
        const campusTotal = buildingReports.reduce(
            (total, building) =>
                total + Number(building.generation || 0),
            0
        );

        // 5. FINAL RESPONSE
        return {

            campus: selectedCampus,

            fromDate,

            toDate,

            totalGeneration: Number(
                campusTotal.toFixed(2)
            ),

            buildings: buildingReports

        };

    }
    catch (err) {

        console.error(
            "CAMPUS REPORT ERROR:",
            err.message
        );

        throw err;

    }

}

// ================= PGT INVERTER ENERGY =================

// ================= PGT INVERTER ENERGY =================

async function getPgtInverterEnergy(stationId, date) {

    try {

        // 1. GET DEVICES
        const devices = await getDevices(stationId);

        // 2. FILTER INVERTERS
        const inverters = devices.filter(d =>
            d.deviceType === "INVERTER" ||
            d.deviceType === "INV" ||
            d.deviceType === 1
        );

        if (!inverters.length) {
            console.log("No inverter found:", stationId);
            return [];
        }

      // 3. GET BOTH ENERGY AND POWER HISTORY WITH LIMITED CONCURRENCY
const historyResults = await mapWithConcurrency(
    inverters,
    4,
    async (inv) =>
        api(
            "/v1.0/device/history",
            {
                deviceSn: String(inv.deviceSn),

                startAt: date,
                endAt: date,

                granularity: 1,

                measurePoints: [
                    "DailyActiveProduction",
                    "TotalActiveACOutputPower"
                ]
            }
        )
);

        // 4. COMBINE ALL INVERTERS
        const timeMap = {};

        for (const result of historyResults) {

            const raw = result.dataList || [];

            raw.forEach(item => {

                const utcDate =
                    new Date(Number(item.time) * 1000);

                // UTC TO IST
                const istDate =
                    new Date(
                        utcDate.getTime() +
                        (5.5 * 60 * 60 * 1000)
                    );

                const datePart =
                    istDate.toISOString().split("T")[0];

                const hours =
                    String(istDate.getUTCHours()).padStart(2, "0");

                const minutes =
                    String(istDate.getUTCMinutes()).padStart(2, "0");

                const time =
                    `${hours}:${minutes}:00`;

                const fullTime =
                    `${datePart} ${time}`;

              // GET ENERGY AND POWER IN ONE PASS
let energyRaw;
let powerRaw;

let hasEnergy = false;
let hasPower = false;

for (const point of item.itemList || []) {

    if (
        !hasEnergy &&
        point.key === "DailyActiveProduction"
    ) {
        energyRaw = point.value;
        hasEnergy = true;
    }

    if (
        !hasPower &&
        point.key === "TotalActiveACOutputPower"
    ) {
        powerRaw = point.value;
        hasPower = true;
    }

    if (hasEnergy && hasPower) {
        break;
    }
}

// ENERGY - kWh
const energy = Number(energyRaw || 0);

// POWER - W
const power = Number(powerRaw || 0);
                if (!timeMap[fullTime]) {

                    timeMap[fullTime] = {
                        energy: 0,
                        power: 0
                    };

                }

                // COMBINE ALL INVERTERS
                timeMap[fullTime].energy += energy;

                timeMap[fullTime].power += power;

            });

        }

        // 5. CONVERT RAW DATA
        const rawData =

            Object.keys(timeMap)
                .sort()
                .map(time => ({

                    time,

                    inverterEnergy:
                        Number(
                            timeMap[time].energy.toFixed(2)
                        ),

                    // W TO kW
                    inverterPowerKw:
                        Number(
                            (timeMap[time].power / 1000).toFixed(2)
                        )

                }));


        // 6. CREATE 15 MINUTE PGT SLOTS
        const pgtData = [];

        if (rawData.length > 0) {

            const firstDate =
                new Date(
                    rawData[0].time.replace(" ", "T")
                );

            firstDate.setMinutes(
                Math.floor(firstDate.getMinutes() / 15) * 15
            );

            firstDate.setSeconds(0);
            firstDate.setMilliseconds(0);

            const lastDate =
                new Date(
                    rawData[rawData.length - 1].time.replace(" ", "T")
                );

                // PRE-CALCULATE RAW TIMESTAMPS ONCE
const rawTimes = rawData.map(row =>
    new Date(row.time.replace(" ", "T")).getTime()
);

            for (
                let slot = new Date(firstDate);
                slot <= lastDate;
                slot.setMinutes(slot.getMinutes() + 15)
            ) {

                const slotTime = new Date(slot);

                let nearest = null;

                let minDifference = Infinity;

             // FIND NEAREST API READING USING PRE-CALCULATED TIME
for (let i = 0; i < rawData.length; i++) {

    const difference =
        Math.abs(
            rawTimes[i] -
            slotTime.getTime()
        );

    if (difference < minDifference) {

        minDifference = difference;

        nearest = rawData[i];

    }

}

                // ACCEPT ONLY WITHIN 5 MINUTES
                if (
                    nearest &&
                    minDifference <= 5 * 60 * 1000
                ) {

                    const hours =
                        String(slotTime.getHours()).padStart(2, "0");

                    const minutes =
                        String(slotTime.getMinutes()).padStart(2, "0");

                    pgtData.push({

                        time:
                            `${hours}:${minutes}:00`,

                        // EXISTING kWh
                        inverterEnergy:
                            nearest.inverterEnergy,

                        // NEW kW
                        inverterPowerKw:
                            nearest.inverterPowerKw

                    });

                }

            }

        }

      

     // Keep original 15-minute rows unchanged.
// Also retain raw inverter readings for exact watcher time.
pgtData.rawData = rawData;

return pgtData;

    }
    catch (err) {

        console.log(
            "PGT Inverter History Error:",
            err.response?.data || err.message
        );

        return [];

    }

}

// =====================================================
// NLCIL PGT CAPACITY MAP
// =====================================================

function normalizeBuildingName(name = "") {
    return String(name)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
}


const testRxBuildingKeys = new Set([
    "NLCILTPS2CWPHSTAGE2INV1",
    "NLCILTPS2CWPHSTAGE2INV2",
    "NLCILTPS2CANTEENBUILDING",
    "NLCILTPS1EXPCANTEEN",
    "NLCILTPS2AOBUILDING",
    "NLCILTPS2SWITCHYARDBUILDINGINV1",
    "NLCILTPS2SWITCHYARDBUILDINGINV2",
    "NLCILTPS2EXPAOBUILDING",
    "NLCILTPS2EXPSCREENHOUSEA",
    "NLCILTPS2EXPSCREENHOUSEB",
    "NLCILTPS2EXPSWITCHYARD40KW",
    "NLCILTPS2EXPASHHANDLING"
]);



const capacityMap = {

      "NLCILLIBRARY": 50.85,
  "NLCILTPS2EXPSWITCHYARD":36.16,

    "NLCILEDUCATIONOFFICE": 23.73,

     "NLCILLDCMAINBUILDINGINV2":72.5,

    "NLCILLDCMAINBULIDINGINV1": 72.5,

    "NLCILGIRLSHIGHSCHOOLINV1": 125.43,

    "NLCILGIRLSHIGHSCHOOLINV2": 125.43,

    "NLCILBOYSHIGHSCHOOLINV1": 125.43,

    "NLCILBOYSHIGHSCHOOLINV2": 125.43,

    "NLCILTPS2EXPSWITCHYARD40KW": 36.13,

    "NLCILTPS2SWITCHYARDBUILDINGINV1": 142.38,

    "NLCILTPS2SWITCHYARDBUILDINGINV2": 142.38,

    "NLCILPSTCBUILDING": 123.17,

    "NLCILTPS1EXPCANTEEN": 33.90,

    "NLCILTPS2EXPSCREENHOUSEA": 98.31,

    "NLCILTPS2EXPSCREENHOUSEB": 73.45,

    "NLCILTPS2EXPASHHANDLING": 40,

    "NLCILNNTPSSOFTENINGPLANT": 109.61,

     "NLCILLDCBLOCK20INVERTER1":100,
   "NLCILLDCBLOCK20INVERTER2":100,
   "NLCILWTPFILTERBED":100.57,
   "NLCILNNTPSBRINEPIT":27.12,
   "NLCILNNTPSDMPLANTINVERTER1":100.57,
   "NLCILNNTPSDMPLANTINVERTER2":100.57,
   "NLCILNNTPSSALTSTORAGEAREA":40.68,
   "NLCILNNTPSSERVICEBUILDING":100.57,
   "NLCILNNTPSWCTPSTORE":10.17,
  "NLCILTPS2CANTEENBUILDING": 81.36,
   "NLCILTPS2AOBUILDING":76.84,
   "NLCILTPS2CWPHSTAGE2INV1":101.7,
   "NLCILTPS2CWPHSTAGE2INV2":101.7,
   "NLCILNNTPSDMPLANTINV1":96.05,
   "NLCILNNTPSDMPLANTINV2":96.05,
  
   "NLCILTPS2EXPAOBUILDING":79.10,
};

// =====================================================
// NLCIL NET METER DIFFERENTIAL MAP
// =====================================================
// Default = 0
// Currently only NNTPS Softening Plant has value
// =====================================================

const netMeterDifferentialMap = {

    // -------------------------------------------------
    // LIBRARY
    // -------------------------------------------------
    "NLCILLIBRARY50KWONGRID": 0,

    // -------------------------------------------------
    // EDUCATION OFFICE
    // -------------------------------------------------
    "NLCILEDUCATIONOFFICE": 0,

    // -------------------------------------------------
    // L&DC
    // -------------------------------------------------
    "NLCILLDCMAINBUILDINGINV225KW": 0,
    "NLCILLDCMAINBULIDINGINV1": 0,

    // -------------------------------------------------
    // GIRLS HIGH SCHOOL
    // -------------------------------------------------
    "NLCILGIRLSHIGHSCHOOLINV1": 0,
    "NLCILGIRLSHIGHSCHOOLINV2": 0,

    // -------------------------------------------------
    // BOYS HIGH SCHOOL
    // -------------------------------------------------
    "NLCILBOYSHIGHSCHOOLINV1": 0,
    "NLCILBOYSHIGHSCHOOLINV2": 0,

    // -------------------------------------------------
    // TPS-2 SWITCH YARD
    // -------------------------------------------------
    "NLCILTPS2EXPSWITCHYARD40KW": 0,
    "NLCILTPS2SWITCHYARDBUILDINGINV1": 0,
    "NLCILTPS2SWITCHYARDBUILDINGINV2": 0,

    // -------------------------------------------------
    // PSTC
    // -------------------------------------------------
    "NLCILPSTCBUILDING": 0,

    // -------------------------------------------------
    // TPS-1 CANTEEN
    // -------------------------------------------------
    "NLCILTPS1EXPCANTEEN": 0,

    // -------------------------------------------------
    // TPS-2 SCREEN HOUSE
    // -------------------------------------------------
    "NLCILTPS2EXPSCREENHOUSEA": 0,
    "NLCILTPS2EXPSCREENHOUSEB": 0,

    // -------------------------------------------------
    // TPS-2 ASH HANDLING
    // -------------------------------------------------
    "NLCILTPS2EXPASHHANDLING": 0,

    // -------------------------------------------------
    // NNTPS SOFTENING PLANT
    // -------------------------------------------------
    "NLCILNNTPSSOFTENINGPLANT": 13.80
};


// =====================================================
// GET NET METER DIFFERENTIAL
// =====================================================

function getNetMeterDifferential(buildingName) {

    const key =
        normalizeBuildingName(buildingName);

    return Number(
        netMeterDifferentialMap[key] ?? 0
    );
}


// =====================================================
// GET CAPACITY
// =====================================================
// =====================================================
// GET CAPACITY
// =====================================================

function getInstalledDcCapacity(buildingName) {

    const key = normalizeBuildingName(buildingName);

    // Exact capacity match
    if (
        capacityMap[key] !== undefined &&
        capacityMap[key] !== null
    ) {
        return Number(capacityMap[key]);
    }

    // NNTPS DM PLANT
    if (key.includes("NLCILNNTPSDMPLANT")) {

        // Individual inverter capacity
        if (
            key.includes("INVERTER1") ||
            key.includes("INV1") ||
            key.includes("INVERTER2") ||
            key.includes("INV2")
        ) {
            return 100.57;
        }

        // Combined DM Plant: Inverter 1 + Inverter 2
        return 201.14;
    }

    // TPS2 CWPH STAGE 2
    if (key.includes("NLCILTPS2CWPHSTAGE2")) {
        return 203.40;
    }

    console.warn(
        "⚠️ PGT CAPACITY NOT FOUND",
        {
            buildingName,
            normalizedKey: key
        }
    );

    return null;
}
// =====================================================
// GET NLCIL BUILDING FROM DEYE STATION LIST
// =====================================================

async function getNLCILBuildingByStationId(stationId) {

    const stations =
        await getStations();

    const station =
        stations.find(
            s =>
                Number(s.id) ===
                Number(stationId)
        );

    if (!station) {

        throw new Error(
            `Station not found: ${stationId}`
        );
    }

    const buildingName =
        String(
            station.name || ""
        ).trim();

    if (
        !buildingName
            .toUpperCase()
            .includes("NLCIL")
    ) {

        throw new Error(
            `PGT currently allowed only for NLCIL. Station: ${stationId}`
        );
    }

    return {

        stationId:
            station.id,

        name:
            buildingName,

        campus:
            "NLCIL"
    };
}
// =====================================================
// PGT COMBINED REPORT
// =====================================================
async function getPgtReport(
    stationId,
    date,
    fromTime,
    toTime
) {

    try {

        // =================================================
        // 0. GET SELECTED NLCIL BUILDING
        // =================================================

        const station =
            await getNLCILBuildingByStationId(
                stationId
            );

        const buildingName =
            station.name;

        const installedDcCapacity =
            getInstalledDcCapacity(
                buildingName
            );

        if (
            installedDcCapacity === null ||
            installedDcCapacity <= 0
        ) {
            throw new Error(
                `Installed DC capacity not configured for ${buildingName}`
            );
        }

        // =================================================
        // 1. GET SELECTED BUILDING INVERTER DATA
        // =================================================

        const inverterData =
            await getPgtInverterEnergy(
                stationId,
                date
            );

        const filteredInverterData =
            inverterData;

        const rawInverterData =
            inverterData.rawData || [];

        // =================================================
        // CHECK INVERTER DATA AVAILABLE
        // =================================================

        const hasInverterData =
            Array.isArray(filteredInverterData) &&
            filteredInverterData.length > 0;

        const safeInverterData = hasInverterData
            ? filteredInverterData
            : [];

        // =================================================
        // 2. GET COMMON GHI / GII / WEATHER DATA
        // =================================================

        const useTestRx =
            testRxBuildingKeys.has(
                normalizeBuildingName(buildingName)
            );

        const weatherResult = useTestRx
            ? await db.query(
                `
                SELECT
                    to_char(
                        to_timestamp(mqtt_timestamp / 1000.0)
                            AT TIME ZONE 'Asia/Kolkata',
                        'YYYY-MM-DD HH24:MI:SS'
                    ) AS time,

                  irradiance AS horizontal_irradiance,
inclined_irradiance,
temperature,
cumulative_irradiance AS horizontal_cumulative,
inclined_cumulative,
is_pgt_start

                FROM weather_logs

                WHERE UPPER(TRIM(campus)) = 'NLCIL'
                  AND DATE(
                      to_timestamp(mqtt_timestamp / 1000.0)
                          AT TIME ZONE 'Asia/Kolkata'
                  ) = $1::date

                ORDER BY mqtt_timestamp ASC;
                `,
                [date]
            )
            : await db.query(
                `
                SELECT
                    to_char(
                        COALESCE(
                            to_timestamp(mqtt_timestamp / 1000.0),
                            created_at
                        ) AT TIME ZONE 'Asia/Kolkata',
                        'YYYY-MM-DD HH24:MI:SS'
                    ) AS time,

                 horizontal_irradiance,
inclined_irradiance,
temperature,
horizontal_cumulative,
inclined_cumulative,
is_pgt_start

                FROM gii_weather_logs

                WHERE DATE(
                    COALESCE(
                        to_timestamp(mqtt_timestamp / 1000.0),
                        created_at
                    ) AT TIME ZONE 'Asia/Kolkata'
                ) = $1::date

                ORDER BY COALESCE(
                    to_timestamp(mqtt_timestamp / 1000.0),
                    created_at
                ) ASC;
                `,
                [date]
            );

        const { rows } = weatherResult;

        console.log(
            "PGT WEATHER SOURCE:",
            buildingName,
            useTestRx ? "TEST/RX" : "LIBRARY/RX"
        );

        // =================================================
        // 3. CONVERT WEATHER DATA
        // =================================================

        const weatherData =
            rows.map(row => ({

                time:
                    row.time,

                ghi:
                    row.horizontal_irradiance !== null &&
                    row.horizontal_irradiance !== undefined
                        ? Number(row.horizontal_irradiance)
                        : null,

                gii:
                    row.inclined_irradiance !== null &&
                    row.inclined_irradiance !== undefined
                        ? Number(row.inclined_irradiance)
                        : null,

                moduleTemp:
                    row.temperature !== null &&
                    row.temperature !== undefined
                        ? Number(row.temperature)
                        : null,

             horizontalCumulative:
    row.horizontal_cumulative !== null &&
    row.horizontal_cumulative !== undefined
        ? Number(row.horizontal_cumulative)
        : null,

inclinedCumulative:
    row.inclined_cumulative !== null &&
    row.inclined_cumulative !== undefined
        ? Number(row.inclined_cumulative)
        : null,

                isPgtStart:
                    row.is_pgt_start === true

            }));
                    // =================================================
        // 4. COMBINE WEATHER + SELECTED INVERTER
        // =================================================

        let previousInverterEnergy = null;

        const report = [];

        for (const inverterRow of safeInverterData) {

            const targetTime =
                String(inverterRow.time || "").substring(0, 5);

            // INVERTER ENERGY INTERVAL
            let inverterEnergyInterval = null;

            if (
                previousInverterEnergy !== null &&
                inverterRow.inverterEnergy !== null &&
                inverterRow.inverterEnergy !== undefined
            ) {

                inverterEnergyInterval = Number(
                    (
                        Number(inverterRow.inverterEnergy) -
                        Number(previousInverterEnergy)
                    ).toFixed(2)
                );

                if (inverterEnergyInterval < 0) {
                    inverterEnergyInterval = 0;
                }
            }

            previousInverterEnergy =
                inverterRow.inverterEnergy;

            // FIND NEAREST WEATHER
            let nearestWeather = null;
            let minDifference = Infinity;

            const targetParts = targetTime.split(":");

            const targetMinutes =
                Number(targetParts[0]) * 60 +
                Number(targetParts[1]);

            for (const weatherRow of weatherData) {

                if (!weatherRow.time) continue;

                const weatherTime =
                    weatherRow.time.split(" ")[1].substring(0, 5);

                const weatherParts = weatherTime.split(":");

                const weatherMinutes =
                    Number(weatherParts[0]) * 60 +
                    Number(weatherParts[1]);

                const difference =
                    Math.abs(targetMinutes - weatherMinutes);

                if (difference < minDifference) {
                    minDifference = difference;
                    nearestWeather = weatherRow;
                }
            }

            // WEATHER WITHIN 10 MINUTES
            if (nearestWeather && minDifference <= 10) {

                report.push({
                    date,
                    time: targetTime,

                  ghi: nearestWeather.ghi,
gii: nearestWeather.gii,
moduleTemp: nearestWeather.moduleTemp,

horizontalCumulative: nearestWeather.horizontalCumulative,
inclinedCumulative: nearestWeather.inclinedCumulative,

                    inverterEnergy: inverterRow.inverterEnergy,
                    inverterEnergyInterval,

                    inverterPowerKw: inverterRow.inverterPowerKw,

                    netMeterReading: null,
                    netExportEnergyInterval: null,
                    ghiIrradiationInterval: null,
                    giiIrradiationInterval: null
                });

            } else {

                report.push({
                    date,
                    time: targetTime,

                    ghi: null,
                    gii: null,
                    moduleTemp: null,
                    horizontalCumulative: null,
inclinedCumulative: null,

                    inverterEnergy: inverterRow.inverterEnergy,
                    inverterEnergyInterval,

                    inverterPowerKw: inverterRow.inverterPowerKw,

                    netMeterReading: null,
                    netExportEnergyInterval: null,
                    ghiIrradiationInterval: null,
                    giiIrradiationInterval: null
                });
            }
        }

        // =====================================================
        // PGT WATCHER EVENT
        // Keep watcher event separate from 15-minute rows.
        // =====================================================

        const watcherRows = weatherData
            .filter(row => row.isPgtStart === true && row.time)
            .map(row => {

                const watcherTime =
                    row.time.split(" ")[1].substring(0, 5);

                const [wh, wm] =
                    watcherTime.split(":").map(Number);

                const watcherMinutes =
                    wh * 60 + wm;

                let nearestInverter = null;
                let nearestDifference = Infinity;

                for (const inverterRow of report) {

                    const inverterTime =
                        String(inverterRow.time || "").substring(0, 5);

                    const [ih, im] =
                        inverterTime.split(":").map(Number);

                    if (
                        !Number.isFinite(ih) ||
                        !Number.isFinite(im)
                    ) {
                        continue;
                    }

                    const difference = Math.abs(
                        watcherMinutes - (ih * 60 + im)
                    );

                    if (difference < nearestDifference) {
                        nearestDifference = difference;
                        nearestInverter = inverterRow;
                    }
                }

                // Actual inverter data only if within 15 minutes
                const usableInverter =
                    nearestInverter && nearestDifference <= 15
                        ? nearestInverter
                        : null;

                return {
                    date,
                    time: watcherTime,

                    ghi: row.ghi,
                    gii: row.gii,
                    moduleTemp: row.moduleTemp,
                    horizontalCumulative: row.horizontalCumulative,
inclinedCumulative: row.inclinedCumulative,

                    inverterEnergy: usableInverter
                        ? usableInverter.inverterEnergy ?? null
                        : null,

                    inverterEnergyInterval: null,

                    inverterPowerKw: usableInverter
                        ? usableInverter.inverterPowerKw ?? null
                        : null,

                    netMeterReading: null,
                    netExportEnergyInterval: null,
                    ghiIrradiationInterval: null,
                    giiIrradiationInterval: null,

                    isPgtStart: true
                };
            })
            .sort((a, b) => a.time.localeCompare(b.time));

        const watcherStartRow =
            watcherRows.length > 0
                ? watcherRows[0]
                : null;

        // First regular inverter row at or after watcher time
        const firstThresholdIndex = report.findIndex(
            row =>
                row.ghi !== null &&
                row.ghi !== undefined &&
                Number(row.ghi) >= 750
        );

        const pgtStartIndex = watcherStartRow
            ? report.findIndex(
                row => row.time >= watcherStartRow.time
            )
            : firstThresholdIndex;
                    // =================================================
        // 5. IRRADIATION INTERVAL
        // ONLY NORMAL 15-MINUTE INVERTER ROWS
        // WATCHER ROWS ARE NOT INCLUDED
        // =================================================

        for (
            let i = 0;
            i < report.length - 1;
            i++
        ) {

            const current = report[i];
            const next = report[i + 1];

            // GHI IRRADIATION
            if (
                current.ghi !== null &&
                current.ghi !== undefined &&
                next.ghi !== null &&
                next.ghi !== undefined
            ) {

                current.ghiIrradiationInterval =
                    Number(
                        (
                            (
                                Number(current.ghi) +
                                Number(next.ghi)
                            ) / 2 * 0.25
                        ).toFixed(2)
                    );
            }

            // GII IRRADIATION
            if (
                current.gii !== null &&
                current.gii !== undefined &&
                next.gii !== null &&
                next.gii !== undefined
            ) {

                current.giiIrradiationInterval =
                    Number(
                        (
                            (
                                Number(current.gii) +
                                Number(next.gii)
                            ) / 2 * 0.25
                        ).toFixed(2)
                    );
            }
        }

        // LAST ROW INTERVAL = NULL
        if (report.length > 0) {

            report[report.length - 1].ghiIrradiationInterval = null;

            report[report.length - 1].giiIrradiationInterval = null;
        }

        // =====================================================
        // 6. CALCULATED ENERGY (kWh)
        // ((CURRENT kW + NEXT kW) / 2) * 0.25
        // =====================================================

        for (
            let i = 0;
            i < report.length;
            i++
        ) {

            const currentPower =
                report[i].inverterPowerKw;

            const nextPower =
                report[i + 1]?.inverterPowerKw;

            if (
                i === report.length - 1 ||
                currentPower === null ||
                currentPower === undefined ||
                nextPower === null ||
                nextPower === undefined
            ) {

                report[i].calculatedKwh = null;
                continue;
            }

            const currentKw = Number(currentPower);
            const nextKw = Number(nextPower);

            if (
                !Number.isFinite(currentKw) ||
                !Number.isFinite(nextKw)
            ) {

                report[i].calculatedKwh = null;
                continue;
            }

            report[i].calculatedKwh =
                Number(
                    (
                        ((currentKw + nextKw) / 2) * 0.25
                    ).toFixed(2)
                );
        }

        // =================================================
        // 7. TOTAL INVERTER ENERGY INTERVAL
        // =====================================================

        const totalInverterEnergyInterval =
            Number(
                report
                    .reduce(
                        (sum, row) =>
                            sum +
                            Number(row.inverterEnergyInterval || 0),
                        0
                    )
                    .toFixed(2)
            );
                    // =================================================
        // 8. PGT START ROW
        // WATCHER TIME TAKES PRIORITY
        // =================================================

        const pgtStartRow = watcherStartRow
            ? watcherStartRow
            : (
                firstThresholdIndex >= 0
                    ? report[firstThresholdIndex]
                    : null
            );

        // =================================================
        // 9. PGT END
        // PGT DURATION = 3 HOURS
        // =================================================

        let pgtEndIndex = -1;

        if (pgtStartRow) {

            const [startHour, startMinute] =
                String(pgtStartRow.time)
                    .split(":")
                    .map(Number);

            const pgtStartMinutes =
                startHour * 60 + startMinute;

            const pgtEndTargetMinutes =
                pgtStartMinutes + 180;

            let closestDifference = Infinity;

            for (
                let i = 0;
                i < report.length;
                i++
            ) {

                const [hour, minute] =
                    String(report[i].time)
                        .split(":")
                        .map(Number);

                const rowMinutes =
                    hour * 60 + minute;

                if (rowMinutes < pgtStartMinutes) {
                    continue;
                }

                if (rowMinutes > pgtEndTargetMinutes) {
                    break;
                }

                const difference =
                    pgtEndTargetMinutes - rowMinutes;

                if (difference < closestDifference) {

                    closestDifference = difference;
                    pgtEndIndex = i;
                }
            }

            // Allow maximum 15 minutes difference
            if (closestDifference > 15) {
                pgtEndIndex = -1;
            }
        }

        const pgtEndRow =
            pgtEndIndex >= 0
                ? report[pgtEndIndex]
                : null;

        // =====================================================
        // 10. TOTAL GII IRRADIATION
        // ONLY WITHIN PGT 3-HOUR PERIOD
        // =====================================================

        const pgtIrradiationRows =
            pgtEndIndex >= 0
                ? report.filter((row, index) =>
                    index >= 0 &&
                    index <= pgtEndIndex &&
                    row.giiIrradiationInterval !== null &&
                    row.giiIrradiationInterval !== undefined
                )
                : [];

        const totalPoaIrradiation =
            Number(
                pgtIrradiationRows
                    .reduce(
                        (sum, row) =>
                            sum +
                            Number(row.giiIrradiationInterval || 0),
                        0
                    )
                    .toFixed(2)
            );

        // =====================================================
        // 11. INITIAL INVERTER ENERGY
        // =====================================================

        const initialInverterEnergy =
            pgtStartRow &&
            pgtStartRow.inverterEnergy !== null &&
            pgtStartRow.inverterEnergy !== undefined
                ? Number(
                    Number(pgtStartRow.inverterEnergy).toFixed(2)
                )
                : null;

        // =====================================================
        // 12. FINAL INVERTER ENERGY
        // =====================================================

        const finalInverterEnergy =
            pgtEndRow &&
            pgtEndRow.inverterEnergy !== null &&
            pgtEndRow.inverterEnergy !== undefined
                ? Number(
                    Number(pgtEndRow.inverterEnergy).toFixed(2)
                )
                : null;

        // =================================================
        // 13. START / END DATETIME
        // =================================================

        const testStartDateTime =
            pgtStartRow
                ? `${date} ${pgtStartRow.time}`
                : null;

        const testEndDateTime =
            pgtEndRow
                ? `${date} ${pgtEndRow.time}`
                : null;

        // =================================================
        // 14. REFERENCE YIELD
        // =================================================

        const referenceYield =
            Number(
                (
                    totalPoaIrradiation / 1000
                ).toFixed(5)
            );

        // =====================================================
        // 15. TOTAL AC ENERGY GENERATED
        // FINAL - INITIAL INVERTER ENERGY
        // =====================================================

        const totalAcEnergyGenerated =
            initialInverterEnergy !== null &&
            finalInverterEnergy !== null
                ? Number(
                    (
                        finalInverterEnergy -
                        initialInverterEnergy
                    ).toFixed(2)
                )
                : null;
                        // =================================================
        // 16. DIFFERENTIAL ENERGY
        // =================================================

        const differentialEnergy =
            getNetMeterDifferential(buildingName);

        // =================================================
        // 17. FINAL YIELD
        // =================================================

        const finalYield =
            totalAcEnergyGenerated !== null
                ? Number(
                    (
                        (
                            totalAcEnergyGenerated -
                            differentialEnergy
                        ) / installedDcCapacity
                    ).toFixed(3)
                )
                : null;

        // =================================================
        // 18. PERFORMANCE RATIO
        // =================================================

        const performanceRatio =
            finalYield !== null &&
            referenceYield !== null &&
            referenceYield !== 0
                ? Number(
                    (
                        (finalYield / referenceYield) * 100
                    ).toFixed(2)
                )
                : null;

        // =================================================
        // 19. GUARANTEED PR
        // =================================================

        const guaranteedPr = 75;

        // =================================================
        // 20. PASS / FAIL
        // =================================================

        const pgtResult =
            performanceRatio !== null
                ? (
                    performanceRatio >= guaranteedPr
                        ? "PASS"
                        : "FAIL"
                )
                : "PENDING";

        // =================================================
        // 21. TOTAL POA kWh/m²
        // =================================================

        const totalPoaKwh =
            Number(
                (
                    totalPoaIrradiation / 1000
                ).toFixed(5)
            );

        // =====================================================
        // 22. ADD WATCHER ROWS TO REPORT
        // AFTER ALL 15-MINUTE CALCULATIONS
        // =====================================================

        for (const watcherRow of watcherRows) {

            const alreadyExists = report.some(
                row =>
                    row.time === watcherRow.time &&
                    row.isPgtStart === true
            );

            if (!alreadyExists) {
                report.push(watcherRow);
            }
        }

        // =====================================================
        // 23. SORT REPORT BY TIME
        // =====================================================

        report.sort((a, b) =>
            a.time.localeCompare(b.time)
        );

        // =================================================
        // 24. FINAL RESPONSE
        // =================================================

        return {

            station: {

                stationId:
                    Number(stationId),

                buildingName:
                    buildingName,

                campus:
                    "NLCIL",

                installedDcCapacity:
                    installedDcCapacity
            },

            rows:
                report,

            totals: {

                inverterEnergyInterval:
                    totalInverterEnergyInterval,

                netExportEnergyInterval:
                    null,

                poaIrradiationInterval:
                    totalPoaIrradiation
            },

            pgtCalculation: {

                buildingName:
                    buildingName,

                stationId:
                    Number(stationId),

                installedDcCapacity:
                    installedDcCapacity,

                testStartDateTime:
                    testStartDateTime,

                testEndDateTime:
                    testEndDateTime,

                totalPoaIrradiation:
                    totalPoaKwh,

                initialInverterEnergy:
                    initialInverterEnergy,

                finalInverterEnergy:
                    finalInverterEnergy,

                totalAcEnergyGenerated:
                    totalAcEnergyGenerated,

                differentialEnergy:
                    differentialEnergy,

                referenceYield:
                    referenceYield,

                finalYield:
                    finalYield,

                performanceRatio:
                    performanceRatio,

                guaranteedPr:
                    guaranteedPr,

                pgtResult:
                    pgtResult
            }

        };

    }

    catch (err) {

        console.error(
            "PGT Report Error:",
            err
        );

        throw err;
    }
}

// =====================================================
// GET ALL NLCIL BUILDINGS FOR PGT
// =====================================================

async function getNLCILPgtStations() {

    try {

        const stations = await getStations();

      const result = stations
    .filter(station => {
        const name =
            String(station.name || "").trim();

        return name
            .toUpperCase()
            .includes("NLCIL");
    })
    .map(station => {

        const buildingName =
            String(station.name || "").trim();

        const mappedCapacity =
            getInstalledDcCapacity(buildingName);

        return {
            stationId: Number(station.id),

            buildingName,

            campus: "NLCIL",

            installedDcCapacity:
                mappedCapacity
        };
    });

     
        return result;

    }
    catch (err) {

        console.error(
            "PGT NLCIL STATIONS ERROR:",
            err.message
        );

        throw err;
    }
}

// =====================================================
// GET ALL NLCIL PGT BUILDINGS
// DEYE + SOLARMAN
// =====================================================

async function getAllNLCILPgtStations() {

    try {

        // -----------------------------
        // 1. DEYE BUILDINGS
        // -----------------------------

      const deyeStations =
    await getNLCILPgtStations();


          const deyeBuildings =
    deyeStations.map(station => ({
        stationId:
            Number(station.stationId),

        buildingName:
            station.buildingName,

        campus: "NLCIL",

        source: "DEYE",

        installedDcCapacity:
            station.installedDcCapacity
    }));

        
        // -----------------------------
        // 3. COMBINE
        // -----------------------------

        const combined = [
            ...deyeBuildings
           
        ];


       

        return combined;

    }
    catch (err) {

        console.error(
            "NLCIL COMBINED PGT BUILDINGS ERROR:",
            err
        );

        throw err;
    }
}

// =====================================================
// NUPPL PGT CAPACITY MAP
// =====================================================

function normalizeBuildingName(name = "") {

    return String(name)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");

}


const nupplCapacityMap = {

    // ================================================
    // STATE OFFICE / STORE / OTHER BUILDINGS
    // ================================================

    "NUPPLESTATEOFFICE": 30.51,

    "NUPPLESTATESTORE": 10.17,

    "NUPPLSCHOOL40KW": 40,

    "NUPPLSCHOOL100KW": 100,

    "NUPPLGENERALHOSPITAL": 122.04,

    "NUPPLTRAININGCENTER": 80.23,


    // ================================================
    // TYPE 3 BLOCKS
    // ================================================

    "NUPPLTYPE3BLOCK1": 25,

    "NUPPLTYPE3BLOCK2": 25,

    "NUPPLTYPE3BLOCK3": 25,

    "NUPPLTYPE3BLOCK4": 25,

    "NUPPLTYPE3BLOCK5": 25,


    // ================================================
    // TYPE 4 BLOCKS
    // ================================================

    "NUPPLTYPE4BLOCK825KW": 26.54,

    "NUPPLTYPE4BLOCK925KW": 26.54,

    "NUPPLTYPE4BLOCK1125KW": 26.54,

    "NUPPLTYPE4BLOCK10": 26.54,

    "NUPPLTYPE4BLOCK7": 26.54,

    "NUPPLTYPE4BLOCK225KW": 26.54,

    "NUPPLTYPE4BLOCK125KW": 26.54,

    "NUPPLTYPE4BLOCK325KW": 26.54,

    "NUPPLTYPE4BLOCK4": 26.54,

    "NUPPLTYPE4BLOCK6": 26.54,

   "NUPLTYPE4BLOCK5": 25.99,
"NUPPLTYPE4BLOCK5": 25.99

};

function getNUPPLInstalledDcCapacity(buildingName) {

    const key = normalizeBuildingName(buildingName);

    // ================================
    // NUPPL TYPE-4 BLOCKS
    // ================================
    if (key.includes("NUPPLTYPE4BLOCK") || key.includes("NUPLTYPE4BLOCK")) {

        // BLOCK 5
        if (key.includes("BLOCK5")) {
            return 25.99;
        }

        // BLOCK 1 to 11 - except BLOCK 5
        const match = key.match(/TYPE4BLOCK(\d+)/);

        if (match) {
            const blockNo = Number(match[1]);

            if (blockNo >= 1 && blockNo <= 11) {
                return 26.54;
            }
        }
    }

    // ================================
    // EXISTING CAPACITY MAP
    // ================================
    const capacity = nupplCapacityMap[key];

    if (
        capacity === undefined ||
        capacity === null
    ) {
        console.warn(
            "⚠️ NUPPL PGT CAPACITY NOT FOUND",
            {
                buildingName,
                normalizedKey: key
            }
        );

        return null;
    }

    return Number(capacity);
}

// =====================================================
// GET ALL NUPPL STATIONS
// =====================================================

async function getNUPPLStations() {

    const buildings = await getSubBuildings();

    const nupplStations =
        buildings.filter(
            building =>
                String(building.campus || "")
                    .toUpperCase() === "NUPPL"
        );

    if (!nupplStations.length) {

        throw new Error(
            "No NUPPL stations found"
        );

    }

  

    return nupplStations;
}


// =====================================================
// NUPPL PGT COMBINED REPORT
// =====================================================
async function getNUPPLPgtReport(
    date,
    fromTime,
    toTime,
    selectedStationId = null
) {

    try {

       

      

    


        // =================================================
        // 1. GET ALL NUPPL STATIONS
        // =================================================

        const nupplStations =
            await getNUPPLStations();

            // =====================================================
// SELECTED BUILDING
// If stationId is provided, process ONLY that building.
// If stationId is null, keep existing consolidated logic.
// =====================================================

let reportStations =
    nupplStations;

if (selectedStationId) {

    reportStations =
        nupplStations.filter(
            building =>
                Number(
                    building.stationId ||
                    building.id
                ) ===
                Number(selectedStationId)
        );

    if (!reportStations.length) {

        throw new Error(
            `NUPPL station not found: ${selectedStationId}`
        );

    }

}

            // =====================================================
// GET CAPACITY FOR EACH NUPPL STATION
// =====================================================

const nupplStationDetails =
    reportStations.map(
        building => {

            const stationId =
                Number(
                    building.stationId ||
                    building.id
                );


            const buildingName =
                String(
                    building.name || ""
                ).trim();


            const installedDcCapacity =
                getNUPPLInstalledDcCapacity(
                    buildingName
                );


            if (
                installedDcCapacity === null ||
                installedDcCapacity <= 0
            ) {

                throw new Error(
                    `NUPPL Installed DC capacity not configured for ${buildingName}`
                );

            }


            return {

                stationId,

                buildingName,

                campus:
                    "NUPPL",

                installedDcCapacity

            };

        }
    );


// =====================================================
// TOTAL NUPPL INSTALLED CAPACITY
// =====================================================

const totalNUPPLInstalledDcCapacity =
    Number(
        nupplStationDetails
            .reduce(
                (
                    sum,
                    station
                ) =>
                    sum +
                    station.installedDcCapacity,
                0
            )
            .toFixed(2)
    );





        // =================================================
        // 2. GET INVERTER DATA FOR ALL NUPPL STATIONS
        // =================================================

      const stationReports =
    await Promise.all(
        reportStations.map(
                    async building => {

                        const stationId =
                            Number(
                                building.stationId ||
                                building.id
                            );

                      

                        const data =
                            await getPgtInverterEnergy(
                                stationId,
                                date
                            );

                        return {
                            stationId,
                            buildingName:
                                building.name,
                            data
                        };

                    }
                )

            );


const combinedTimeMap = {};

for (const stationReport of stationReports) {
    for (const row of stationReport.data) {
        if (!row || !row.time) continue;

        const time = String(row.time).substring(0, 5);

        if (time < fromTime || time > toTime) continue;

        const energy = Number(row.inverterEnergy);
        const power = Number(row.inverterPowerKw);

        if (!Number.isFinite(energy)) continue;

        if (!combinedTimeMap[time]) {
            combinedTimeMap[time] = {
                energy: 0,
                power: 0
            };
        }

        combinedTimeMap[time].energy += energy;

        if (Number.isFinite(power)) {
            combinedTimeMap[time].power += power;
        }
    }
}

const combinedInverterData = Object.keys(combinedTimeMap)
    .sort()
    .map(time => ({
        time: `${date} ${time}:00`,
        inverterEnergy: Number(combinedTimeMap[time].energy.toFixed(2)),
        inverterPowerKw: Number(combinedTimeMap[time].power.toFixed(2))
    }));


        // =================================================
        // 5. GET NUPPL WEATHER DATA
        // =================================================
        //
        // IMPORTANT:
        // NUPPL uses NUPPL weather_logs.
        //
        // NOT gii_weather_logs.
        //
        // Param_1 -> GHI
        // Param_3 -> GII
        //
        // =================================================

        const weatherResult =
            await db.query(
                `
               SELECT
    to_char(
        created_at
            AT TIME ZONE 'Asia/Kolkata',
        'YYYY-MM-DD HH24:MI:SS'
    ) AS time,

    irradiance,
    temperature,
    inclined_irradiance,
    cumulative_irradiance,
    inclined_cumulative,
    is_pgt_start

FROM weather_logs

WHERE UPPER(TRIM(campus)) = 'NUPPL'

AND DATE(
    created_at
        AT TIME ZONE 'Asia/Kolkata'
) = $1::date

ORDER BY created_at ASC
                `,
                [date]
            );

const weatherData =
    (weatherResult.rows || []).map(row => ({
        time: row.time,

        ghi:
            row.irradiance != null
                ? Number(row.irradiance)
                : null,

        gii:
            row.inclined_irradiance != null
                ? Number(row.inclined_irradiance)
                : null,

        moduleTemp:
            row.temperature != null
                ? Number(row.temperature)
                : null,

        horizontalCumulative:
            row.cumulative_irradiance != null
                ? Number(row.cumulative_irradiance)
                : null,

        inclinedCumulative:
            row.inclined_cumulative != null
                ? Number(row.inclined_cumulative)
                : null,

        isPgtStart: row.is_pgt_start === true
    }));


        // =================================================
        // 6. COMBINE INVERTER + WEATHER
        // =================================================

        const report = [];


        for (
            const inverterRow
            of combinedInverterData
        ) {

            const targetTime =
                String(
                    inverterRow.time
                ).substring(11, 16);


            const targetMinutes =
                (
                    Number(
                        targetTime
                            .split(":")[0]
                    ) * 60
                )
                +
                Number(
                    targetTime
                        .split(":")[1]
                );


            let nearestWeather =
                null;

            let minDifference =
                Infinity;


            // =================================================
            // FIND NEAREST NUPPL WEATHER
            // =================================================

            for (
                const weatherRow
                of weatherData
            ) {

                if (
                    !weatherRow.time
                ) {
                    continue;
                }


                const weatherTime =
                    weatherRow.time
                        .split(" ")[1]
                        .substring(0, 5);


                const weatherParts =
                    weatherTime.split(":");


                const weatherMinutes =
                    (
                        Number(
                            weatherParts[0]
                        ) * 60
                    )
                    +
                    Number(
                        weatherParts[1]
                    );


                const difference =
                    Math.abs(
                        targetMinutes -
                        weatherMinutes
                    );


                if (
                    difference <
                    minDifference
                ) {

                    minDifference =
                        difference;

                    nearestWeather =
                        weatherRow;

                }

            }


            // =================================================
            // WEATHER WITHIN 10 MINUTES
            // =================================================

            if (
                nearestWeather &&
                minDifference <= 10
            ) {

                report.push({

                    date,

                    time:
                        targetTime,

                    ghi:
                        nearestWeather.ghi,

                    gii:
                        nearestWeather.gii,

                    moduleTemp:
                        nearestWeather.moduleTemp,

                        horizontalCumulative: nearestWeather.horizontalCumulative,
inclinedCumulative: nearestWeather.inclinedCumulative,

                    inverterEnergy:
                        inverterRow.inverterEnergy,
                        inverterPowerKw:
    inverterRow.inverterPowerKw,

                    inverterEnergyInterval:
                        null,

                    netMeterReading:
                        null,

                    netExportEnergyInterval:
                        null,

                    ghiIrradiationInterval:
                        null,

                    giiIrradiationInterval:
                        null

                });

            }
            else {

                report.push({

                    date,

                    time:
                        targetTime,

                    ghi:
                        null,

                    gii:
                        null,

                    moduleTemp:
                        null,

                        horizontalCumulative: null,
inclinedCumulative: null,

                    inverterEnergy:
                        inverterRow.inverterEnergy,

                    inverterEnergyInterval:
                        null,

                    netMeterReading:
                        null,

                    netExportEnergyInterval:
                        null,

                    ghiIrradiationInterval:
                        null,

                    giiIrradiationInterval:
                        null

                });

            }

        }

          // =====================================================
// NUPPL PGT WATCHER EVENT
// Keep watcher event separate from 15-minute rows.
// =====================================================

const watcherRows = weatherData
    .filter(row => {

        if (
            row.isPgtStart !== true ||
            !row.time
        ) {
            return false;
        }

        const watcherTime =
            row.time.split(" ")[1].substring(0, 5);

        return (
            watcherTime >= fromTime &&
            watcherTime <= toTime
        );
    })
    .map(row => {

        const watcherTime =
            row.time.split(" ")[1].substring(0, 5);

        const [wh, wm] =
            watcherTime.split(":").map(Number);

        const watcherMinutes =
            wh * 60 + wm;

        let nearestInverter = null;
        let nearestDifference = Infinity;

        for (const inverterRow of report) {

            const inverterTime =
                String(inverterRow.time || "").substring(0, 5);

            const [ih, im] =
                inverterTime.split(":").map(Number);

            if (
                !Number.isFinite(ih) ||
                !Number.isFinite(im)
            ) {
                continue;
            }

            const difference = Math.abs(
                watcherMinutes - (ih * 60 + im)
            );

            if (difference < nearestDifference) {
                nearestDifference = difference;
                nearestInverter = inverterRow;
            }
        }

        // Use inverter snapshot only when within 15 minutes
        const usableInverter =
            nearestInverter && nearestDifference <= 15
                ? nearestInverter
                : null;

        return {
            date,
            time: watcherTime,

            ghi: row.ghi,
            gii: row.gii,
            moduleTemp: row.moduleTemp,

            horizontalCumulative: row.horizontalCumulative,
inclinedCumulative: row.inclinedCumulative,

            inverterEnergy: usableInverter
                ? usableInverter.inverterEnergy ?? null
                : null,

            inverterEnergyInterval: null,

            inverterPowerKw: usableInverter
                ? usableInverter.inverterPowerKw ?? null
                : null,

            netMeterReading: null,
            netExportEnergyInterval: null,

            ghiIrradiationInterval: null,
            giiIrradiationInterval: null,

            isPgtStart: true
        };
    })
    .sort((a, b) => a.time.localeCompare(b.time));

const watcherStartRow =
    watcherRows.length > 0
        ? watcherRows[0]
        : null;

        // =================================================
        // 7. INVERTER ENERGY INTERVAL
        // =================================================

        let previousInverterEnergy =
            null;


        for (
            const row
            of report
        ) {

            if (
                previousInverterEnergy !== null &&
                row.inverterEnergy !== null &&
                row.inverterEnergy !== undefined
            ) {

                row.inverterEnergyInterval =
                    Number(
                        (
                            Number(
                                row.inverterEnergy
                            )
                            -
                            Number(
                                previousInverterEnergy
                            )
                        ).toFixed(2)
                    );


                // Meter reset protection
                if (
                    row.inverterEnergyInterval < 0
                ) {

                    row.inverterEnergyInterval =
                        0;

                }

            }


            previousInverterEnergy =
                row.inverterEnergy;

        }


        // =================================================
        // 8. IRRADIATION INTERVAL
        //
        // ((CURRENT + NEXT) / 2) * 0.25
        //
        // SAME FORMULA AS EXISTING PGT
        // =================================================

        for (
            let i = 0;
            i < report.length - 1;
            i++
        ) {

            const current =
                report[i];

            const next =
                report[i + 1];


            // =================================================
            // GHI INTERVAL
            // =================================================

            if (
                current.ghi !== null &&
                current.ghi !== undefined &&
                next.ghi !== null &&
                next.ghi !== undefined
            ) {

                current.ghiIrradiationInterval =
                    Number(
                        (
                            (
                                Number(
                                    current.ghi
                                )
                                +
                                Number(
                                    next.ghi
                                )
                            ) / 2
                            * 0.25
                        ).toFixed(2)
                    );

            }


            // =================================================
            // GII INTERVAL
            // =================================================

            if (
                current.gii !== null &&
                current.gii !== undefined &&
                next.gii !== null &&
                next.gii !== undefined
            ) {

                current.giiIrradiationInterval =
                    Number(
                        (
                            (
                                Number(
                                    current.gii
                                )
                                +
                                Number(
                                    next.gii
                                )
                            ) / 2
                            * 0.25
                        ).toFixed(2)
                    );

            }

        }


        // =================================================
        // LAST ROW INTERVAL = NULL
        // =================================================

        if (
            report.length > 0
        ) {

            report[
                report.length - 1
            ].ghiIrradiationInterval =
                null;


            report[
                report.length - 1
            ].giiIrradiationInterval =
                null;

        }

// =====================================================
// CALCULATED ENERGY (kWh)
// SAME AS NLCIL
// ((CURRENT kW + NEXT kW) / 2) * 0.25
// =====================================================

for (let i = 0; i < report.length; i++) {

    const currentPower =
        report[i].inverterPowerKw;

    const nextPower =
        report[i + 1]?.inverterPowerKw;

    if (
        i === report.length - 1 ||
        currentPower === null ||
        currentPower === undefined ||
        nextPower === null ||
        nextPower === undefined
    ) {
        report[i].calculatedKwh = null;
        continue;
    }

    const currentKw = Number(currentPower);
    const nextKw = Number(nextPower);

    if (
        !Number.isFinite(currentKw) ||
        !Number.isFinite(nextKw)
    ) {
        report[i].calculatedKwh = null;
        continue;
    }

    report[i].calculatedKwh =
        Number(
            (
                ((currentKw + nextKw) / 2) * 0.25
            ).toFixed(2)
        );
}
 
 
// =====================================================
// NUPPL - INSERT WATCHER ROWS INTO FINAL REPORT
// =====================================================

for (const watcherRow of watcherRows) {

    // Ignore watcher events outside selected time range
    if (
        watcherRow.time < fromTime ||
        watcherRow.time > toTime
    ) {
        continue;
    }

    const existingIndex = report.findIndex(
        row => row.time === watcherRow.time
    );

    if (existingIndex >= 0) {

        // Same timestamp: merge into existing inverter row
        report[existingIndex] = {
            ...report[existingIndex],
            ghi: watcherRow.ghi,
            gii: watcherRow.gii,
            moduleTemp: watcherRow.moduleTemp,
            isPgtStart: true,
            remarks: "PGT TEST START"
        };

    } else {

        // New exact watcher timestamp
        report.push({
            ...watcherRow,
            remarks: "PGT TEST START"
        });
    }
}

// Chronological order
report.sort((a, b) =>
    a.time.localeCompare(b.time)
);


// =====================================================
// RECALCULATE GHI / GII USING ACTUAL TIME DIFFERENCE
// =====================================================

for (let i = 0; i < report.length; i++) {

    const current = report[i];
    const next = report[i + 1];

    current.ghiIrradiationInterval = null;
    current.giiIrradiationInterval = null;

    if (!next) continue;

    const toMinutes = time => {
        const [hour, minute] =
            String(time).substring(0, 5).split(":").map(Number);

        return hour * 60 + minute;
    };

    const elapsedMinutes =
        toMinutes(next.time) - toMinutes(current.time);

    if (elapsedMinutes <= 0) continue;

    const elapsedHours = elapsedMinutes / 60;

    // GHI
    if (
        current.ghi != null &&
        next.ghi != null &&
        Number.isFinite(Number(current.ghi)) &&
        Number.isFinite(Number(next.ghi))
    ) {
        current.ghiIrradiationInterval =
            Number(
                (
                    (Number(current.ghi) + Number(next.ghi))
                    / 2 * elapsedHours
                ).toFixed(2)
            );
    }

    // GII
    if (
        current.gii != null &&
        next.gii != null &&
        Number.isFinite(Number(current.gii)) &&
        Number.isFinite(Number(next.gii))
    ) {
        current.giiIrradiationInterval =
            Number(
                (
                    (Number(current.gii) + Number(next.gii))
                    / 2 * elapsedHours
                ).toFixed(2)
            );
    }
}


        // =================================================
        // 9. TOTAL INVERTER ENERGY INTERVAL
        // =================================================

        const totalInverterEnergyInterval =
            Number(
                report
                    .reduce(
                        (
                            sum,
                            row
                        ) =>
                            sum +
                            Number(
                                row.inverterEnergyInterval ||
                                0
                            ),
                        0
                    )
                    .toFixed(2)
            );

// =====================================================
// NUPPL PGT START
// WATCHER PRIORITY, OTHERWISE FIRST GHI >= 750
// =====================================================

const firstThresholdIndex = report.findIndex(row =>
    row.ghi !== null &&
    row.ghi !== undefined &&
    Number.isFinite(Number(row.ghi)) &&
    Number(row.ghi) >= 750 &&
    row.inverterEnergy !== null &&
    row.inverterEnergy !== undefined &&
    Number.isFinite(Number(row.inverterEnergy))
);

const pgtStartRow = watcherStartRow ||
    (
        firstThresholdIndex >= 0
            ? report[firstThresholdIndex]
            : null
    );

const pgtStartIndex = pgtStartRow
    ? report.findIndex(row =>
        row.time === pgtStartRow.time &&
        (
            pgtStartRow.isPgtStart === true
                ? row.isPgtStart === true
                : !row.isPgtStart
        )
    )
    : -1;


// =====================================================
// NUPPL PGT END
// START + 3 HOURS
// NEAREST VALID INVERTER ROW WITHIN 15 MINUTES
// =====================================================

let pgtEndIndex = -1;

if (pgtStartIndex >= 0 && pgtStartRow) {

    const startTime =
        String(pgtStartRow.time).substring(0, 5);

    const [startHour, startMinute] =
        startTime.split(":").map(Number);

    const startMinutes =
        startHour * 60 + startMinute;

    const targetMinutes =
        startMinutes + 180;

    let closestDifference = Infinity;

    report.forEach((row, index) => {

        if (
            index <= pgtStartIndex ||
            row.isPgtStart === true ||
            row.inverterEnergy === null ||
            row.inverterEnergy === undefined ||
            !Number.isFinite(Number(row.inverterEnergy))
        ) {
            return;
        }

        const rowTime =
            String(row.time || "").substring(0, 5);

        const [hour, minute] =
            rowTime.split(":").map(Number);

        if (
            !Number.isFinite(hour) ||
            !Number.isFinite(minute)
        ) {
            return;
        }

        const rowMinutes =
            hour * 60 + minute;

        const difference =
            Math.abs(rowMinutes - targetMinutes);

        if (
            rowMinutes >= startMinutes &&
            difference <= 15 &&
            difference < closestDifference
        ) {
            closestDifference = difference;
            pgtEndIndex = index;
        }
    });
}

const pgtEndRow =
    pgtEndIndex >= 0
        ? report[pgtEndIndex]
        : null;


// =====================================================
// NUPPL PGT REPORT RANGE
// =====================================================

let pgtReport = [];

if (
    pgtStartIndex >= 0 &&
    pgtEndIndex >= pgtStartIndex
) {
    pgtReport = report.slice(
        pgtStartIndex,
        pgtEndIndex + 1
    );
}


// =====================================================
// NUPPL TOTAL POA / GII
// SUM OF INTERVAL VALUES
// =====================================================

const totalPoaIrradiation =
    Number(
        pgtReport.reduce(
            (sum, row) =>
                sum + Number(row.giiIrradiationInterval || 0),
            0
        ).toFixed(2)
    );

        // =================================================
        // 14. INITIAL INVERTER ENERGY
        // =================================================

        const initialInverterEnergy =
            pgtStartRow &&
            pgtStartRow.inverterEnergy !== null &&
            pgtStartRow.inverterEnergy !== undefined
                ? Number(
                    Number(
                        pgtStartRow.inverterEnergy
                    ).toFixed(2)
                )
                : null;


        // =================================================
        // 15. FINAL INVERTER ENERGY
        // =================================================

        const finalInverterEnergy =
            pgtEndRow &&
            pgtEndRow.inverterEnergy !== null &&
            pgtEndRow.inverterEnergy !== undefined
                ? Number(
                    Number(
                        pgtEndRow.inverterEnergy
                    ).toFixed(2)
                )
                : null;


        // =================================================
        // 16. TEST START / END
        // =================================================

        const testStartDateTime =
            pgtStartRow
                ? `${date} ${pgtStartRow.time}`
                : null;


        const testEndDateTime =
            pgtEndRow
                ? `${date} ${pgtEndRow.time}`
                : null;


        // =================================================
        // 17. TOTAL AC ENERGY
        //
        // FINAL - INITIAL
        // =================================================

        const totalAcEnergyGenerated =
            initialInverterEnergy !== null &&
            finalInverterEnergy !== null
                ? Number(
                    (
                        finalInverterEnergy -
                        initialInverterEnergy
                    ).toFixed(2)
                )
                : null;


        // =================================================
        // 18. DIFFERENTIAL ENERGY
        //
        // Net meter not currently available
        // DEFAULT = 0
        // =================================================

        const differentialEnergy =
            0;


        // =================================================
        // 19. REFERENCE YIELD
        //
        // TOTAL GII / 1000
        // =================================================

        const referenceYield =
            Number(
                (
                    totalPoaIrradiation /
                    1000
                ).toFixed(5)
            );


     // =====================================================
// FINAL YIELD
//
// (TOTAL AC ENERGY - DIFFERENTIAL ENERGY)
// / TOTAL NUPPL INSTALLED DC CAPACITY
// =====================================================

const finalYield =
    totalAcEnergyGenerated !== null &&
    totalNUPPLInstalledDcCapacity > 0

        ? Number(
            (
                (
                    totalAcEnergyGenerated -
                    differentialEnergy
                )
                /
                totalNUPPLInstalledDcCapacity
            ).toFixed(3)
        )

        : null;


        // =================================================
        // 21. PERFORMANCE RATIO
        //
        // FINAL YIELD / REFERENCE YIELD * 100
        // =================================================

        const performanceRatio =
            finalYield !== null &&
            referenceYield !== null &&
            referenceYield !== 0
                ? Number(
                    (
                        (
                            finalYield /
                            referenceYield
                        )
                        * 100
                    ).toFixed(2)
                )
                : null;


        // =================================================
        // 22. GUARANTEED PR
        // =================================================

        const guaranteedPr =
            75;


        // =================================================
        // 23. PASS / FAIL
        // =================================================

        const pgtResult =
            performanceRatio !== null
                ? (
                    performanceRatio >=
                    guaranteedPr
                        ? "PASS"
                        : "FAIL"
                )
                : "PENDING";


        // =================================================
        // 24. TOTAL POA kWh/m²
        // =================================================

        const totalPoaKwh =
            Number(
                (
                    totalPoaIrradiation /
                    1000
                ).toFixed(5)
            );


            const selectedStationDetails =
    nupplStationDetails[0];

const responseStationId =
    selectedStationId
        ? Number(selectedStationId)
        : "NUPPL";

const responseBuildingName =
    selectedStationId
        ? selectedStationDetails.buildingName
        : "NUPPL RTS";

        // =================================================
        // LOG
        // =================================================

       

        // =================================================
        // FINAL RESPONSE
        // =================================================

        return {

        station: {
    stationId:
        responseStationId,

    buildingName:
        responseBuildingName,

    campus:
        "NUPPL",

    installedDcCapacity:
        totalNUPPLInstalledDcCapacity
},

// =====================================================
// EACH NUPPL STATION CAPACITY
// =====================================================



            // =================================================
            // ALL REPORT ROWS
            // =================================================

            rows:
                report,


            // =================================================
            // PGT ONLY ROWS
            // =================================================

           pgtRows:
    pgtReport,


            // =================================================
            // TOTALS
            // =================================================

            totals: {

                inverterEnergyInterval:
                    totalInverterEnergyInterval,

                netExportEnergyInterval:
                    null,

                poaIrradiationInterval:
                    totalPoaIrradiation

            },


            // =================================================
            // PGT CALCULATION
            // =================================================

           pgtCalculation: {

    buildingName:
        responseBuildingName,

    stationId:
        responseStationId,

    installedDcCapacity:
        totalNUPPLInstalledDcCapacity,

                testStartDateTime,

                testEndDateTime,

                totalPoaIrradiation:
                    totalPoaKwh,

                initialInverterEnergy,

                finalInverterEnergy,

                totalAcEnergyGenerated,

                differentialEnergy,

                referenceYield,

                finalYield,

                performanceRatio,

                guaranteedPr,

                pgtResult

            }

        };

    }
    catch (err) {

        console.error(
            "NUPPL PGT Report Error:",
            err
        );

        throw err;

    }

}

// =====================================================
// GET ALL NUPPL BUILDINGS FOR PGT DROPDOWN
// =====================================================

async function getNUPPLPgtStations() {

    try {

        const stations =
            await getNUPPLStations();
            

        const result =
            stations.map(building => {

                const stationId =
                    Number(
                        building.stationId ||
                        building.id
                    );

                const buildingName =
                    String(
                        building.name || ""
                    ).trim();

                const installedDcCapacity =
                    getNUPPLInstalledDcCapacity(
                        buildingName
                    );

                return {
                    stationId,
                    buildingName,
                    campus: "NUPPL",
                    installedDcCapacity
                };

            })
            .filter(station =>
                station.installedDcCapacity !== null &&
                station.installedDcCapacity > 0
            );

        return result;

    }
    catch (err) {

        console.error(
            "PGT NUPPL STATIONS ERROR:",
            err.message
        );

        throw err;

    }

}
// =====================================================
// SOLARMAN PGT INVERTER ENERGY
//
// SOLARMAN ONLY
// Deye API is NOT used here.
//
// Flow:
// Solarman Station
//      ↓
// Station Device API
//      ↓
// Inverter deviceSn
//      ↓
// Solarman Device History API
//      ↓
// DailyActiveProduction
//      ↓
// 15-minute cumulative inverter energy
//
// Existing Deye / Weather / Cumulative APIs untouched
// =====================================================

// async function getSolarmanPgtInverterEnergy(
//     stationId,
//     date
// ) {
//     try {

//         // =================================================
//         // 1. GET SOLARMAN INVERTER DEVICES
//         // =================================================

//         const devices =
//             await getSolarmanDevices(stationId);

//         console.log(
//             "SOLARMAN PGT DEVICES:",
//             {
//                 stationId,
//                 deviceCount: devices.length,
//                 devices: devices.map(inv => ({
//                     deviceSn: inv.deviceSn,
//                     deviceId: inv.deviceId,
//                     deviceType: inv.deviceType
//                 }))
//             }
//         );


//         // =================================================
//         // 2. FILTER ONLY INVERTERS
//         // =================================================

//         const inverters =
//             devices.filter(device => {

//                 const type =
//                     String(
//                         device?.deviceType ?? ""
//                     )
//                     .trim()
//                     .toUpperCase();

//                 return (
//                     type === "INVERTER" ||
//                     type === "INV" ||
//                     type === "1"
//                 );
//             });


//         console.log(
//             "SOLARMAN PGT INVERTERS:",
//             {
//                 stationId,
//                 inverterCount: inverters.length,

//                 inverters:
//                     inverters.map(inv => ({
//                         deviceSn: inv.deviceSn,
//                         deviceId: inv.deviceId,
//                         deviceType: inv.deviceType
//                     }))
//             }
//         );


//         // =================================================
//         // 3. NO INVERTER
//         // =================================================

//         if (!inverters.length) {

//             console.warn(
//                 "NO SOLARMAN INVERTER FOUND:",
//                 stationId
//             );

//             return [];
//         }


//         // =================================================
//         // 4. GET DEVICE HISTORY
//         //
//         // IMPORTANT:
//         //
//         // DO NOT USE:
//         // getSolarmanPgtFrameHistory()
//         //
//         // DO NOT USE:
//         // /station/v1.0/history
//         //
//         // USE:
//         // getSolarmanDeviceHistory()
//         //
//         // This is inverter-level history.
//         // =================================================

//         const historyResults =
//             await Promise.all(

//                 inverters.map(
//                     async inv => {

//                         const deviceSn =
//                             String(
//                                 inv.deviceSn
//                             );


//                         console.log(
//                             "SOLARMAN DEVICE HISTORY REQUEST:",
//                             {
//                                 stationId,
//                                 deviceSn,
//                                 date
//                             }
//                         );


//                         const result =
//                             await getSolarmanDeviceHistory(
//                                 deviceSn,
//                                 date
//                             );


//                         console.log(
//                             "SOLARMAN DEVICE HISTORY RESPONSE:",
//                             {
//                                 stationId,
//                                 deviceSn,

//                                 success:
//                                     result?.success,

//                                 count:
//                                     result?.dataList
//                                         ?.length || 0,

//                                 first:
//                                     result?.dataList?.[0],

//                                 last:
//                                     result?.dataList?.[
//                                         result?.dataList?.length - 1
//                                     ]
//                             }
//                         );


//                         return result;
//                     }
//                 )
//             );


//         // =================================================
//         // 5. COMBINE ALL INVERTERS
//         //
//         // Same timestamp:
//         //
//         // INV1 + INV2 + INV3
//         // =================================================

//         const timeMap = {};


//         for (
//             const result
//             of historyResults
//         ) {

//             const raw =
//                 result?.dataList || [];


//             for (
//                 const item
//                 of raw
//             ) {

//                 if (
//                     item?.time === undefined ||
//                     item?.time === null
//                 ) {
//                     continue;
//                 }


//                 // =================================================
//                 // UTC TIMESTAMP
//                 // =================================================

//                 const utcDate =
//                     new Date(
//                         Number(item.time) * 1000
//                     );


//                 if (
//                     Number.isNaN(
//                         utcDate.getTime()
//                     )
//                 ) {
//                     continue;
//                 }


//                 // =================================================
//                 // UTC → IST
//                 // =================================================

//                 const istDate =
//                     new Date(
//                         utcDate.getTime() +
//                         (
//                             5.5 *
//                             60 *
//                             60 *
//                             1000
//                         )
//                     );


//                 const datePart =
//                     istDate
//                         .toISOString()
//                         .split("T")[0];


//                 const hours =
//                     String(
//                         istDate.getUTCHours()
//                     )
//                     .padStart(2, "0");


//                 const minutes =
//                     String(
//                         istDate.getUTCMinutes()
//                     )
//                     .padStart(2, "0");


//                 const time =
//                     `${hours}:${minutes}:00`;


//                 const fullTime =
//                     `${datePart} ${time}`;


//                 // =================================================
//                 // DAILY ACTIVE PRODUCTION
//                 //
//                 // This is cumulative inverter energy
//                 // for that day.
//                 // =================================================

//                 const energy =
//                     Number(
//                         item.itemList
//                             ?.find(
//                                 point =>
//                                     point.key ===
//                                     "DailyActiveProduction"
//                             )
//                             ?.value || 0
//                     );


//                 console.log(
//                     "SOLARMAN PGT ENERGY POINT:",
//                     {
//                         stationId,
//                         deviceSn:
//                             result?.deviceSn,

//                         deviceTime:
//                             item.time,

//                         fullTime,

//                         energy
//                     }
//                 );


//                 // =================================================
//                 // COMBINE MULTIPLE INVERTERS
//                 // =================================================

//                 if (
//                     !timeMap[fullTime]
//                 ) {
//                     timeMap[fullTime] = 0;
//                 }


//                 timeMap[fullTime] +=
//                     energy;
//             }
//         }


//         // =================================================
//         // 6. RAW SOLARMAN DATA
//         // =================================================

//         const rawData =
//             Object.keys(timeMap)
//                 .sort()
//                 .map(time => ({

//                     time,

//                     inverterEnergy:
//                         Number(
//                             timeMap[time]
//                                 .toFixed(2)
//                         )

//                 }));


//         console.log(
//             "SOLARMAN PGT RAW DATA:",
//             {
//                 stationId,
//                 date,

//                 count:
//                     rawData.length,

//                 first:
//                     rawData[0],

//                 last:
//                     rawData[
//                         rawData.length - 1
//                     ]
//             }
//         );


//         // =================================================
//         // 7. FINAL 15-MINUTE DATA
//         // =================================================

//         const pgtData = [];


//         for (
//             const row
//             of rawData
//         ) {

//             const rowTime =
//                 row.time.substring(
//                     11,
//                     16
//                 );


//             if (
//                 !/^\d{2}:\d{2}$/
//                     .test(rowTime)
//             ) {
//                 continue;
//             }


//             pgtData.push({

//                 time:
//                     `${rowTime}:00`,

//                 inverterEnergy:
//                     Number(
//                         row.inverterEnergy
//                     )

//             });
//         }


//         // =================================================
//         // 8. FINAL LOG
//         // =================================================

//         console.log(
//             "SOLARMAN PGT FINAL INVERTER DATA:",
//             {
//                 stationId,

//                 count:
//                     pgtData.length,

//                 first:
//                     pgtData[0],

//                 last:
//                     pgtData[
//                         pgtData.length - 1
//                     ]
//             }
//         );


//         return pgtData;

//     }
//     catch (err) {

//         console.error(
//             "SOLARMAN PGT INVERTER ERROR:",
//             err.response?.data ||
//             err.message
//         );

//         throw err;
//     }
// }
// // =====================================================
// // SOLARMAN PGT REPORT
// // Same calculation as DEYE PGT
// // =====================================================

// async function getSolarmanPgtReport(
//     stationId,
//     buildingName,
//     installedDcCapacity,
//     date,
//     fromTime,
//     toTime
// ) {

//     try {

//         // =================================================
//         // 0. VALIDATE CAPACITY
//         // =================================================

//         if (
//             installedDcCapacity === null ||
//             installedDcCapacity === undefined ||
//             Number(installedDcCapacity) <= 0
//         ) {

//             throw new Error(
//                 `Installed DC capacity not configured for ${buildingName}`
//             );
//         }

//         console.log(
//             "SOLARMAN PGT SELECTED BUILDING:",
//             {
//                 stationId,
//                 buildingName,
//                 installedDcCapacity
//             }
//         );


//         // =================================================
//         // 1. GET SOLARMAN INVERTER DATA
//         // =================================================

//         const inverterData =
//             await getSolarmanPgtInverterEnergy(
//                 stationId,
//                 date
//             );


//         // =================================================
//         // 2. FILTER SELECTED TIME
//         // =================================================

//         const filteredInverterData =
//             inverterData.filter(row => {

//                 const time =
//                     String(
//                         row.time || ""
//                     ).substring(0, 5);

//                 return (
//                     time >= fromTime &&
//                     time <= toTime
//                 );
//             });


//         // =================================================
//         // 3. GET COMMON WEATHER DATA
//         // =================================================

//         const { rows } =
//             await db.query(
//                 `
//                 SELECT
//                     to_char(
//                         created_at
//                             AT TIME ZONE 'Asia/Kolkata',
//                         'YYYY-MM-DD HH24:MI:SS'
//                     ) AS time,

//                     horizontal_irradiance,

//                     inclined_irradiance,

//                     temperature,

//                     inclined_cumulative

//                 FROM gii_weather_logs

//                 WHERE DATE(
//                     created_at
//                         AT TIME ZONE 'Asia/Kolkata'
//                 ) = $1::date

//                 ORDER BY created_at ASC;
//                 `,
//                 [date]
//             );


//         // =================================================
//         // 4. CONVERT WEATHER DATA
//         // =================================================

//         const weatherData =
//             rows.map(row => ({

//                 time:
//                     row.time,

//                 ghi:
//                     row.horizontal_irradiance !== null &&
//                     row.horizontal_irradiance !== undefined
//                         ? Number(
//                             row.horizontal_irradiance
//                         )
//                         : null,

//                 gii:
//                     row.inclined_irradiance !== null &&
//                     row.inclined_irradiance !== undefined
//                         ? Number(
//                             row.inclined_irradiance
//                         )
//                         : null,

//                 moduleTemp:
//                     row.temperature !== null &&
//                     row.temperature !== undefined
//                         ? Number(
//                             row.temperature
//                         )
//                         : null,

//                 inclinedCumulative:
//                     row.inclined_cumulative !== null &&
//                     row.inclined_cumulative !== undefined
//                         ? Number(
//                             row.inclined_cumulative
//                         )
//                         : null
//             }));


//         // =================================================
//         // 5. COMBINE INVERTER + WEATHER
//         // =================================================

//         let previousInverterEnergy =
//             null;

//         const report = [];


//         for (
//             const inverterRow
//             of filteredInverterData
//         ) {

//             const targetTime =
//                 String(
//                     inverterRow.time || ""
//                 ).substring(0, 5);


//             // =================================================
//             // INVERTER ENERGY INTERVAL
//             // =================================================

//             let inverterEnergyInterval =
//                 null;

//             if (
//                 previousInverterEnergy !== null &&
//                 inverterRow.inverterEnergy !== null &&
//                 inverterRow.inverterEnergy !== undefined
//             ) {

//                 inverterEnergyInterval =
//                     Number(
//                         (
//                             Number(
//                                 inverterRow.inverterEnergy
//                             ) -
//                             Number(
//                                 previousInverterEnergy
//                             )
//                         ).toFixed(2)
//                     );

//                 if (
//                     inverterEnergyInterval < 0
//                 ) {
//                     inverterEnergyInterval = 0;
//                 }
//             }

//             previousInverterEnergy =
//                 inverterRow.inverterEnergy;


//             // =================================================
//             // FIND NEAREST WEATHER
//             // =================================================

//             let nearestWeather =
//                 null;

//             let minDifference =
//                 Infinity;


//             const targetParts =
//                 targetTime.split(":");

//             const targetMinutes =
//                 Number(targetParts[0]) * 60 +
//                 Number(targetParts[1]);


//             for (
//                 const weatherRow
//                 of weatherData
//             ) {

//                 if (!weatherRow.time) {
//                     continue;
//                 }

//                 const weatherTime =
//                     weatherRow.time
//                         .split(" ")[1]
//                         .substring(0, 5);

//                 const weatherParts =
//                     weatherTime.split(":");

//                 const weatherMinutes =
//                     Number(weatherParts[0]) * 60 +
//                     Number(weatherParts[1]);


//                 const difference =
//                     Math.abs(
//                         targetMinutes -
//                         weatherMinutes
//                     );


//                 if (
//                     difference <
//                     minDifference
//                 ) {

//                     minDifference =
//                         difference;

//                     nearestWeather =
//                         weatherRow;
//                 }
//             }


//             // =================================================
//             // WEATHER WITHIN 10 MINUTES
//             // =================================================

//             if (
//                 nearestWeather &&
//                 minDifference <= 10
//             ) {

//                 report.push({

//                     date,

//                     time:
//                         targetTime,

//                     ghi:
//                         nearestWeather.ghi,

//                     gii:
//                         nearestWeather.gii,

//                     moduleTemp:
//                         nearestWeather.moduleTemp,

//                     inverterEnergy:
//                         inverterRow.inverterEnergy,

//                     inverterEnergyInterval:
//                         inverterEnergyInterval,

//                     netMeterReading:
//                         null,

//                     netExportEnergyInterval:
//                         null,

//                     ghiIrradiationInterval:
//                         null,

//                     giiIrradiationInterval:
//                         null
//                 });

//             }
//             else {

//                 report.push({

//                     date,

//                     time:
//                         targetTime,

//                     ghi: null,

//                     gii: null,

//                     moduleTemp: null,

//                     inverterEnergy:
//                         inverterRow.inverterEnergy,

//                     inverterEnergyInterval:
//                         inverterEnergyInterval,

//                     netMeterReading:
//                         null,

//                     netExportEnergyInterval:
//                         null,

//                     ghiIrradiationInterval:
//                         null,

//                     giiIrradiationInterval:
//                         null
//                 });
//             }
//         }


//         // =================================================
//         // 6. PGT START
//         // FIRST GHI > 750
//         // =================================================

//         const pgtStartIndex =
//             report.findIndex(
//                 row =>
//                     row.ghi !== null &&
//                     row.ghi !== undefined &&
//                     Number(row.ghi) > 750
//             );


//         // =================================================
//         // 7. IRRADIATION INTERVAL
//         // =================================================

//         for (
//             let i = 0;
//             i < report.length - 1;
//             i++
//         ) {

//             const current =
//                 report[i];

//             const next =
//                 report[i + 1];


//             // GHI
//             if (
//                 current.ghi !== null &&
//                 current.ghi !== undefined &&
//                 next.ghi !== null &&
//                 next.ghi !== undefined
//             ) {

//                 current.ghiIrradiationInterval =
//                     Number(
//                         (
//                             (
//                                 Number(
//                                     current.ghi
//                                 ) +
//                                 Number(
//                                     next.ghi
//                                 )
//                             ) / 2 * 0.25
//                         ).toFixed(2)
//                     );
//             }


//             // GII
//             if (
//                 current.gii !== null &&
//                 current.gii !== undefined &&
//                 next.gii !== null &&
//                 next.gii !== undefined
//             ) {

//                 current.giiIrradiationInterval =
//                     Number(
//                         (
//                             (
//                                 Number(
//                                     current.gii
//                                 ) +
//                                 Number(
//                                     next.gii
//                                 )
//                             ) / 2 * 0.25
//                         ).toFixed(2)
//                     );
//             }
//         }


//         // =================================================
//         // 8. LAST ROW INTERVAL NULL
//         // =================================================

//         if (report.length > 0) {

//             report[
//                 report.length - 1
//             ].ghiIrradiationInterval = null;

//             report[
//                 report.length - 1
//             ].giiIrradiationInterval = null;
//         }


//         // =================================================
//         // 9. TOTAL INVERTER ENERGY INTERVAL
//         // =================================================

//         const totalInverterEnergyInterval =
//             Number(
//                 report
//                     .reduce(
//                         (sum, row) =>
//                             sum +
//                             Number(
//                                 row.inverterEnergyInterval || 0
//                             ),
//                         0
//                     )
//                     .toFixed(2)
//             );


//         // =================================================
//         // 10. PGT END
//         // =================================================

//         let pgtEndIndex = -1;

//         let pgtCumulativeGii = 0;


//         if (
//             pgtStartIndex >= 0
//         ) {

//             for (
//                 let i = pgtStartIndex;
//                 i < report.length;
//                 i++
//             ) {

//                 const row =
//                     report[i];


//                 const ghiValid =
//                     row.ghi !== null &&
//                     row.ghi !== undefined &&
//                     row.ghi !== "" &&
//                     !isNaN(
//                         Number(row.ghi)
//                     );


//                 const giiValid =
//                     row.gii !== null &&
//                     row.gii !== undefined &&
//                     row.gii !== "" &&
//                     !isNaN(
//                         Number(row.gii)
//                     );


//                 // Missing irradiance -> skip
//                 if (
//                     !ghiValid ||
//                     !giiValid
//                 ) {
//                     continue;
//                 }


//                 // Latest valid row
//                 pgtEndIndex = i;


//                 // Add GII interval
//                 pgtCumulativeGii +=
//                     Number(
//                         row.giiIrradiationInterval || 0
//                     );


//                 // 5000 Wh/m2 reached
//                 if (
//                     pgtCumulativeGii >= 5000
//                 ) {

//                     pgtEndIndex = i;

//                     break;
//                 }
//             }
//         }


//         // =================================================
//         // 11. START / END ROW
//         // =================================================

//         const pgtStartRow =
//             pgtStartIndex >= 0
//                 ? report[pgtStartIndex]
//                 : null;


//         const pgtEndRow =
//             pgtEndIndex >= 0
//                 ? report[pgtEndIndex]
//                 : null;


//         // =================================================
//         // 12. TOTAL POA IRRADIATION
//         // =================================================

//         const totalPoaIrradiation =
//             (
//                 pgtStartIndex >= 0 &&
//                 pgtEndIndex >= pgtStartIndex
//             )
//                 ? Number(
//                     report
//                         .slice(
//                             pgtStartIndex,
//                             pgtEndIndex + 1
//                         )
//                         .reduce(
//                             (sum, row) =>
//                                 sum +
//                                 Number(
//                                     row.giiIrradiationInterval || 0
//                                 ),
//                             0
//                         )
//                         .toFixed(2)
//                 )
//                 : null;


//         // =================================================
//         // 13. INITIAL INVERTER ENERGY
//         // =================================================

//         const initialInverterEnergy =
//             pgtStartRow &&
//             pgtStartRow.inverterEnergy !== null &&
//             pgtStartRow.inverterEnergy !== undefined
//                 ? Number(
//                     Number(
//                         pgtStartRow.inverterEnergy
//                     ).toFixed(2)
//                 )
//                 : null;


//         // =================================================
//         // 14. FINAL INVERTER ENERGY
//         // =================================================

//         const finalInverterEnergy =
//             pgtEndRow &&
//             pgtEndRow.inverterEnergy !== null &&
//             pgtEndRow.inverterEnergy !== undefined
//                 ? Number(
//                     Number(
//                         pgtEndRow.inverterEnergy
//                     ).toFixed(2)
//                 )
//                 : null;


//         // =================================================
//         // 15. START / END DATETIME
//         // =================================================

//         const testStartDateTime =
//             pgtStartRow
//                 ? `${date} ${pgtStartRow.time}`
//                 : null;

//         const testEndDateTime =
//             pgtEndRow
//                 ? `${date} ${pgtEndRow.time}`
//                 : null;


//         // =================================================
//         // 16. REFERENCE YIELD
//         // =================================================

//         const referenceYield =
//             totalPoaIrradiation !== null
//                 ? Number(
//                     (
//                         totalPoaIrradiation /
//                         1000
//                     ).toFixed(5)
//                 )
//                 : null;


//         // =================================================
//         // 17. TOTAL AC ENERGY
//         // =================================================

//         const totalAcEnergyGenerated =
//             initialInverterEnergy !== null &&
//             finalInverterEnergy !== null
//                 ? Number(
//                     (
//                         finalInverterEnergy -
//                         initialInverterEnergy
//                     ).toFixed(2)
//                 )
//                 : null;


//         // =================================================
//         // 18. DIFFERENTIAL ENERGY
//         // =================================================

//         // Solarman has no separate manual net-meter map here.
//         const differentialEnergy = 0;


//         // =================================================
//         // 19. FINAL YIELD
//         // =================================================

//         const finalYield =
//             totalAcEnergyGenerated !== null
//                 ? Number(
//                     (
//                         (
//                             totalAcEnergyGenerated -
//                             differentialEnergy
//                         ) /
//                         Number(
//                             installedDcCapacity
//                         )
//                     ).toFixed(3)
//                 )
//                 : null;


//         // =================================================
//         // 20. PERFORMANCE RATIO
//         // =================================================

//         const performanceRatio =
//             finalYield !== null &&
//             referenceYield !== null &&
//             referenceYield !== 0
//                 ? Number(
//                     (
//                         (
//                             finalYield /
//                             referenceYield
//                         ) * 100
//                     ).toFixed(2)
//                 )
//                 : null;


//         // =================================================
//         // 21. GUARANTEED PR
//         // =================================================

//         const guaranteedPr = 75;


//         // =================================================
//         // 22. PASS / FAIL
//         // =================================================

//         const pgtResult =
//             performanceRatio !== null
//                 ? (
//                     performanceRatio >=
//                     guaranteedPr
//                         ? "PASS"
//                         : "FAIL"
//                 )
//                 : "PENDING";


//         // =================================================
//         // 23. TOTAL POA kWh/m2
//         // =================================================

//         const totalPoaKwh =
//             totalPoaIrradiation !== null
//                 ? Number(
//                     (
//                         totalPoaIrradiation /
//                         1000
//                     ).toFixed(5)
//                 )
//                 : null;


//         // =================================================
//         // LOG
//         // =================================================

//         console.log(
//             "SOLARMAN PGT CALCULATION:",
//             {
//                 stationId,
//                 buildingName,
//                 installedDcCapacity,
//                 pgtStartIndex,
//                 pgtEndIndex,
//                 testStartDateTime,
//                 testEndDateTime,
//                 totalPoaIrradiation,
//                 totalPoaKwh,
//                 initialInverterEnergy,
//                 finalInverterEnergy,
//                 totalAcEnergyGenerated,
//                 differentialEnergy,
//                 referenceYield,
//                 finalYield,
//                 performanceRatio,
//                 guaranteedPr,
//                 pgtResult
//             }
//         );


//         // =================================================
//         // FINAL RESPONSE
//         // Same response structure as DEYE
//         // =================================================

//         return {

//             station: {

//                 stationId:
//                     Number(stationId),

//                 buildingName:
//                     buildingName,

//                 campus:
//                     "NLCIL",

//                 source:
//                     "SOLARMAN",

//                 installedDcCapacity:
//                     Number(
//                         installedDcCapacity
//                     )
//             },


//             rows:
//                 report,


//             totals: {

//                 inverterEnergyInterval:
//                     totalInverterEnergyInterval,

//                 netExportEnergyInterval:
//                     null,

//                 poaIrradiationInterval:
//                     totalPoaIrradiation
//             },


//             pgtCalculation: {

//                 buildingName:
//                     buildingName,

//                 stationId:
//                     Number(stationId),

//                 installedDcCapacity:
//                     Number(
//                         installedDcCapacity
//                     ),

//                 testStartDateTime,

//                 testEndDateTime,

//                 totalPoaIrradiation:
//                     totalPoaKwh,

//                 initialInverterEnergy,

//                 finalInverterEnergy,

//                 totalAcEnergyGenerated,

//                 differentialEnergy,

//                 referenceYield,

//                 finalYield,

//                 performanceRatio,

//                 guaranteedPr,

//                 pgtResult
//             }
//         };

//     }
//     catch (err) {

//         console.error(
//             "SOLARMAN PGT REPORT ERROR:",
//             err
//         );

//         throw err;
//     }
// }
// =====================================================
// NLCIL PGT SUMMARY REPORT
// =====================================================
// Returns all NLCIL buildings with Performance Ratio
// =====================================================

async function getNLCILPgtSummary(
    date,
    fromTime,
    toTime
) {
    try {

        console.log(
            "========================================"
        );

        console.log(
            "NLCIL PGT SUMMARY REPORT START"
        );

        // =================================================
        // 1. GET ALL NLCIL BUILDINGS
        // =================================================

        const stations =
            await getAllNLCILPgtStations();


        // =================================================
        // 2. CALCULATE PGT FOR ALL BUILDINGS
        // =================================================

        const results =
            await Promise.allSettled(

                stations.map(
                    async (station) => {

                        try {

                          let report = null;

if (station.source === "DEYE") {

    report =
        await getPgtReport(
            station.stationId,
            date,
            fromTime,
            toTime
        );

}
else if (station.source === "SOLARMAN") {

    report =
        await getSolarmanPgtReport(
            station.stationId,
            station.buildingName,
            station.installedDcCapacity,
            date,
            fromTime,
            toTime
        );

}


const calculation =
    report?.pgtCalculation;


return {

    buildingName:
        station.buildingName,

    performanceRatio:
        calculation?.performanceRatio
        ?? null

};

                        }
                        catch (err) {

                            console.error(
                                "NLCIL SUMMARY BUILDING ERROR:",
                                station.buildingName,
                                err.message
                            );


                           return {
    buildingName:
        station.buildingName,

    performanceRatio:
        null
};

                        }

                    }
                )

            );


        // =================================================
        // 3. CONVERT RESULTS
        // =================================================

        const summary =
            results.map(
                result => {

                    if (
                        result.status ===
                        "fulfilled"
                    ) {

                        return result.value;

                    }


                    return {
    buildingName:
        "Unknown",

    performanceRatio:
        null
};

                }
            );


        // =================================================
        // 4. SORT BY BUILDING NAME
        // =================================================

        summary.sort(
            (a, b) =>
                String(
                    a.buildingName
                ).localeCompare(
                    String(
                        b.buildingName
                    )
                )
        );


        // =================================================
        // 5. FINAL RESPONSE
        // =================================================

        return {

            campus:
                "NLCIL",

            date,

            fromTime,

            toTime,

            guaranteedPr:
                75,

            totalBuildings:
                summary.length,

            buildings:
                summary

        };

    }
    catch (err) {

        console.error(
            "NLCIL PGT SUMMARY ERROR:",
            err
        );

        throw err;

    }
}


// =====================================================
// NUPPL PGT SUMMARY REPORT
// =====================================================
// Returns ALL NUPPL buildings with Performance Ratio
// =====================================================

async function getNUPPLPgtSummary(
    date,
    fromTime,
    toTime
) {
    try {

        console.log(
            "========================================"
        );

        console.log(
            "NUPPL PGT SUMMARY REPORT START"
        );


        // =================================================
        // 1. GET ALL NUPPL BUILDINGS
        // =================================================

        const stations =
            await getNUPPLPgtStations();


        // =================================================
        // 2. CALCULATE PGT FOR EACH BUILDING
        // =================================================

        const results =
            await Promise.allSettled(

                stations.map(
                    async (station) => {

                        try {

                            const report =
                                await getNUPPLPgtReport(
                                    date,
                                    fromTime,
                                    toTime,
                                    station.stationId
                                );


                            const calculation =
                                report?.pgtCalculation;


                            return {

                                stationId:
                                    station.stationId,

                                buildingName:
                                    station.buildingName,

                                performanceRatio:
                                    calculation?.performanceRatio
                                    ?? null

                            };

                        }
                        catch (err) {

                            console.error(
                                "NUPPL SUMMARY BUILDING ERROR:",
                                station.buildingName,
                                err.message
                            );


                            return {

                                stationId:
                                    station.stationId,

                                buildingName:
                                    station.buildingName,

                                performanceRatio:
                                    null

                            };

                        }

                    }
                )

            );


        // =================================================
        // 3. CONVERT RESULTS
        // =================================================

        const summary =
            results.map(
                result => {

                    if (
                        result.status ===
                        "fulfilled"
                    ) {

                        return result.value;

                    }


                    return {

                        stationId:
                            null,

                        buildingName:
                            "Unknown",

                        performanceRatio:
                            null

                    };

                }
            );


        // =================================================
        // 4. SORT BY BUILDING NAME
        // =================================================

        summary.sort(
            (a, b) =>
                String(
                    a.buildingName
                ).localeCompare(
                    String(
                        b.buildingName
                    )
                )
        );


        // =================================================
        // 5. FINAL RESPONSE
        // =================================================

        return {

            campus:
                "NUPPL",

            date,

            fromTime,

            toTime,

            guaranteedPr:
                75,

            totalBuildings:
                summary.length,

            buildings:
                summary

        };

    }
    catch (err) {

        console.error(
            "NUPPL PGT SUMMARY ERROR:",
            err
        );

        throw err;

    }
}

// =====================================================
// BTPS PGT CAPACITY MAP
// =====================================================

const btpsCapacityMap = {

    "NLCBTPSOHCBUILDING25KW": 23.73,

    "NLCBTPSOFFICERSCLUB": 27.12,

    "NLCBTPSTAOFFICE25KW": 23.73,

    "NLCBTPSNEWSCHOOLBUILDINGINV2": 25,

    "NLCBTPSNEWSCHOOLBUILDINGINV1": 125,

    "NLCBTPSEMPLOYEESCLUB": 28.82,

    "NLCBTPSNEWCISFBARRACKS": 80.23,

    "NLCBTPSTHERMALCANTEEN": 67.24

};


// =====================================================
// GET BTPS INSTALLED DC CAPACITY
// =====================================================

function getBTPSInstalledDcCapacity(buildingName) {

    const key =
        normalizeBuildingName(buildingName);

    const capacity =
        btpsCapacityMap[key];

    if (
        capacity === undefined ||
        capacity === null
    ) {

        console.warn(
            "⚠️ BTPS PGT CAPACITY NOT FOUND",
            {
                buildingName,
                normalizedKey: key
            }
        );

        return null;
    }

    return Number(capacity);
}


// =====================================================
// GET ALL BTPS STATIONS
// =====================================================

async function getBTPSStations() {

    const buildings =
        await getSubBuildings();

    const btpsStations =
        buildings.filter(
            building =>
                String(
                    building.campus || ""
                )
                .toUpperCase() === "BTPS"
        );

    if (!btpsStations.length) {

        throw new Error(
            "No BTPS stations found"
        );
    }

    return btpsStations;
}


// =====================================================
// BTPS PGT COMBINED REPORT
// =====================================================

async function getBTPSPgtReport(
    date,
    fromTime,
    toTime,
    selectedStationId = null
) {

    try {

        console.log(
            "========================================"
        );

        console.log(
            "BTPS PGT REPORT START"
        );


        // =================================================
        // 1. GET ALL BTPS STATIONS
        // =================================================

        const btpsStations =
            await getBTPSStations();


        // =================================================
        // SELECTED BUILDING
        // =================================================

        let reportStations =
            btpsStations;

        if (selectedStationId) {

            reportStations =
                btpsStations.filter(
                    building =>
                        Number(
                            building.stationId ||
                            building.id
                        ) ===
                        Number(
                            selectedStationId
                        )
                );

            if (!reportStations.length) {

                throw new Error(
                    `BTPS station not found: ${selectedStationId}`
                );
            }
        }


        // =================================================
        // GET CAPACITY
        // =================================================

        const btpsStationDetails =
            reportStations.map(
                building => {

                    const stationId =
                        Number(
                            building.stationId ||
                            building.id
                        );

                    const buildingName =
                        String(
                            building.name || ""
                        ).trim();

                    const installedDcCapacity =
                        getBTPSInstalledDcCapacity(
                            buildingName
                        );

                    if (
                        installedDcCapacity === null ||
                        installedDcCapacity <= 0
                    ) {

                        throw new Error(
                            `BTPS Installed DC capacity not configured for ${buildingName}`
                        );
                    }

                    return {

                        stationId,

                        buildingName,

                        campus: "BTPS",

                        installedDcCapacity

                    };

                }
            );


        // =================================================
        // TOTAL BTPS INSTALLED CAPACITY
        // =================================================

        const totalBTPSInstalledDcCapacity =
            Number(
                btpsStationDetails
                    .reduce(
                        (
                            sum,
                            station
                        ) =>
                            sum +
                            station.installedDcCapacity,
                        0
                    )
                    .toFixed(2)
            );


        // =================================================
        // 2. GET INVERTER DATA
        // =================================================

        const stationReports =
            await Promise.all(
                reportStations.map(
                    async building => {

                        const stationId =
                            Number(
                                building.stationId ||
                                building.id
                            );

                        const data =
                            await getPgtInverterEnergy(
                                stationId,
                                date
                            );

                        return {

                            stationId,

                            buildingName:
                                building.name,

                            data

                        };

                    }
                )
            );


     
const combinedTimeMap = {};

for (const stationReport of stationReports) {
    for (const row of stationReport.data) {
        if (!row || !row.time) continue;

        const time = String(row.time).substring(0, 5);

        if (time < fromTime || time > toTime) continue;

        const energy = Number(row.inverterEnergy);
        const power = Number(row.inverterPowerKw);

        if (!Number.isFinite(energy)) continue;

        if (!combinedTimeMap[time]) {
            combinedTimeMap[time] = {
                energy: 0,
                power: 0
            };
        }

        combinedTimeMap[time].energy += energy;

        if (Number.isFinite(power)) {
            combinedTimeMap[time].power += power;
        }
    }
}

const combinedInverterData = Object.keys(combinedTimeMap)
    .sort()
    .map(time => ({
        time: `${date} ${time}:00`,
        inverterEnergy: Number(combinedTimeMap[time].energy.toFixed(2)),
        inverterPowerKw: Number(combinedTimeMap[time].power.toFixed(2))
    }));



        // =================================================
        // 5. GET BTPS WEATHER DATA
        //
        // weather_logs
        // campus = BTPS
        //
        // irradiance -> GHI
        // inclined_irradiance -> GII
        // =================================================

       const weatherResult =
    await db.query(
        `
        SELECT
            to_char(
                to_timestamp(mqtt_timestamp / 1000)
                    AT TIME ZONE 'Asia/Kolkata',
                'YYYY-MM-DD HH24:MI:SS'
            ) AS time,

            irradiance,
            temperature,
            inclined_irradiance,
            cumulative_irradiance,
            inclined_cumulative,
            is_pgt_start

        FROM weather_logs

        WHERE UPPER(TRIM(campus)) = 'BTPS'

        AND DATE(
            to_timestamp(mqtt_timestamp / 1000)
                AT TIME ZONE 'Asia/Kolkata'
        ) = $1::date

        ORDER BY mqtt_timestamp ASC
        `,
        [date]
    );

        const weatherData =
            weatherResult.rows.map(
                row => ({

                    time:
                        row.time,

                    ghi:
                        row.irradiance !== null &&
                        row.irradiance !== undefined
                            ? Number(
                                row.irradiance
                            )
                            : null,

                    gii:
                        row.inclined_irradiance !== null &&
                        row.inclined_irradiance !== undefined
                            ? Number(
                                row.inclined_irradiance
                            )
                            : null,

                    moduleTemp:
                        row.temperature !== null &&
                        row.temperature !== undefined
                            ? Number(
                                row.temperature
                            )
                            : null,

                  horizontalCumulative:
    row.cumulative_irradiance !== null &&
    row.cumulative_irradiance !== undefined
        ? Number(
            row.cumulative_irradiance
        )
        : null,

                    inclinedCumulative:
                        row.inclined_cumulative !== null &&
                        row.inclined_cumulative !== undefined
                            ? Number(
                                row.inclined_cumulative
                            )
                            : null,
                            isPgtStart:
    row.is_pgt_start === true

                })
            );


        // =================================================
        // 6. COMBINE INVERTER + WEATHER
        // =================================================

        const report = [];


        for (
            const inverterRow
            of combinedInverterData
        ) {

            const targetTime =
                String(
                    inverterRow.time
                )
                .substring(11, 16);


            const targetParts =
                targetTime.split(":");


            const targetMinutes =
                (
                    Number(
                        targetParts[0]
                    ) * 60
                )
                +
                Number(
                    targetParts[1]
                );


            let nearestWeather =
                null;

            let minDifference =
                Infinity;


            // =================================================
            // FIND NEAREST WEATHER
            // =================================================

            for (
                const weatherRow
                of weatherData
            ) {

                if (
                    !weatherRow.time
                ) {
                    continue;
                }


                const weatherTime =
                    weatherRow.time
                        .split(" ")[1]
                        .substring(0, 5);


                const weatherParts =
                    weatherTime.split(":");


                const weatherMinutes =
                    (
                        Number(
                            weatherParts[0]
                        ) * 60
                    )
                    +
                    Number(
                        weatherParts[1]
                    );


                const difference =
                    Math.abs(
                        targetMinutes -
                        weatherMinutes
                    );


                if (
                    difference <
                    minDifference
                ) {

                    minDifference =
                        difference;

                    nearestWeather =
                        weatherRow;

                }

            }


            // =================================================
            // WEATHER WITHIN 10 MINUTES
            // =================================================

            if (
                nearestWeather &&
                minDifference <= 10
            ) {

                report.push({

                    date,

                    time:
                        targetTime,

                    ghi:
                        nearestWeather.ghi,

                    gii:
                        nearestWeather.gii,

                    moduleTemp:
                        nearestWeather.moduleTemp,

                        horizontalCumulative: nearestWeather.horizontalCumulative,
inclinedCumulative: nearestWeather.inclinedCumulative,

                    inverterEnergy:
                        inverterRow.inverterEnergy,

                        inverterPowerKw:
    inverterRow.inverterPowerKw,

                    inverterEnergyInterval:
                        null,

                    netMeterReading:
                        null,

                    netExportEnergyInterval:
                        null,

                    ghiIrradiationInterval:
                        null,

                    giiIrradiationInterval:
                        null

                });

            }
            else {

                report.push({

                    date,

                    time:
                        targetTime,

                    ghi: null,

                    gii: null,

                    moduleTemp: null,

                    horizontalCumulative: null,
inclinedCumulative: null,

                    inverterEnergy:
                        inverterRow.inverterEnergy,

                    inverterEnergyInterval:
                        null,

                    netMeterReading:
                        null,

                    netExportEnergyInterval:
                        null,

                    ghiIrradiationInterval:
                        null,

                    giiIrradiationInterval:
                        null

                });

            }

        }

          // =====================================================
// BTPS PGT WATCHER EVENT
// Keep watcher event separate from inverter rows
// =====================================================

const watcherRows = weatherData
    .filter(row => {

        if (
            row.isPgtStart !== true ||
            !row.time
        ) {
            return false;
        }

        const watcherTime =
            row.time.split(" ")[1].substring(0, 5);

        return (
            watcherTime >= fromTime &&
            watcherTime <= toTime
        );
    })
    .map(row => {

        const watcherTime =
            row.time.split(" ")[1].substring(0, 5);

        const [wh, wm] =
            watcherTime.split(":").map(Number);

        const watcherMinutes =
            wh * 60 + wm;

        let nearestInverter = null;
        let nearestDifference = Infinity;

        for (const inverterRow of report) {

            const inverterTime =
                String(inverterRow.time || "").substring(0, 5);

            const [ih, im] =
                inverterTime.split(":").map(Number);

            if (
                !Number.isFinite(ih) ||
                !Number.isFinite(im)
            ) {
                continue;
            }

            const difference = Math.abs(
                watcherMinutes - (ih * 60 + im)
            );

            if (difference < nearestDifference) {
                nearestDifference = difference;
                nearestInverter = inverterRow;
            }
        }

        const usableInverter =
            nearestInverter && nearestDifference <= 15
                ? nearestInverter
                : null;

        return {

            date,

            time: watcherTime,

            ghi: row.ghi,
            gii: row.gii,
            moduleTemp: row.moduleTemp,

            horizontalCumulative: row.horizontalCumulative,
inclinedCumulative: row.inclinedCumulative,

            inverterEnergy: usableInverter
                ? usableInverter.inverterEnergy ?? null
                : null,

            inverterEnergyInterval: null,

            inverterPowerKw: usableInverter
                ? usableInverter.inverterPowerKw ?? null
                : null,

            calculatedKwh: null,

            netMeterReading: null,
            netExportEnergyInterval: null,

            ghiIrradiationInterval: null,
            giiIrradiationInterval: null,

            isPgtStart: true
        };
    })
    .sort((a, b) =>
        a.time.localeCompare(b.time)
    );

const watcherStartRow =
    watcherRows.length > 0
        ? watcherRows[0]
        : null;

        // =================================================
        // 7. INVERTER ENERGY INTERVAL
        // =================================================

        let previousInverterEnergy =
            null;


        for (
            const row
            of report
        ) {

            if (
                previousInverterEnergy !== null &&
                row.inverterEnergy !== null &&
                row.inverterEnergy !== undefined
            ) {

                row.inverterEnergyInterval =
                    Number(
                        (
                            Number(
                                row.inverterEnergy
                            )
                            -
                            Number(
                                previousInverterEnergy
                            )
                        ).toFixed(2)
                    );


                // Meter reset protection
                if (
                    row.inverterEnergyInterval < 0
                ) {

                    row.inverterEnergyInterval =
                        0;

                }

            }


            previousInverterEnergy =
                row.inverterEnergy;

        }


        // =================================================
        // 8. IRRADIATION INTERVAL
        //
        // ((CURRENT + NEXT) / 2) * 0.25
        //
        // IMPORTANT:
        // Calculation starts from selected FROM TIME.
        // PGT START does NOT control this calculation.
        // =================================================

        for (
            let i = 0;
            i < report.length - 1;
            i++
        ) {

            const current =
                report[i];

            const next =
                report[i + 1];


            // =================================================
            // GHI INTERVAL
            // =================================================

            if (
                current.ghi !== null &&
                current.ghi !== undefined &&
                next.ghi !== null &&
                next.ghi !== undefined
            ) {

                current.ghiIrradiationInterval =
                    Number(
                        (
                            (
                                Number(
                                    current.ghi
                                )
                                +
                                Number(
                                    next.ghi
                                )
                            ) / 2
                            * 0.25
                        ).toFixed(2)
                    );

            }


            // =================================================
            // GII INTERVAL
            // =================================================

            if (
                current.gii !== null &&
                current.gii !== undefined &&
                next.gii !== null &&
                next.gii !== undefined
            ) {

                current.giiIrradiationInterval =
                    Number(
                        (
                            (
                                Number(
                                    current.gii
                                )
                                +
                                Number(
                                    next.gii
                                )
                            ) / 2
                            * 0.25
                        ).toFixed(2)
                    );

            }

        }


        // =================================================
        // LAST ROW INTERVAL = NULL
        // =================================================

        if (
            report.length > 0
        ) {

            report[
                report.length - 1
            ].ghiIrradiationInterval =
                null;

            report[
                report.length - 1
            ].giiIrradiationInterval =
                null;

        }


// =====================================================
// CALCULATED ENERGY (kWh)
// SAME AS NLCIL
// ((CURRENT kW + NEXT kW) / 2) * 0.25
// =====================================================

for (let i = 0; i < report.length; i++) {

    const currentPower =
        report[i].inverterPowerKw;

    const nextPower =
        report[i + 1]?.inverterPowerKw;

    if (
        i === report.length - 1 ||
        currentPower === null ||
        currentPower === undefined ||
        nextPower === null ||
        nextPower === undefined
    ) {
        report[i].calculatedKwh = null;
        continue;
    }

    const currentKw = Number(currentPower);
    const nextKw = Number(nextPower);

    if (
        !Number.isFinite(currentKw) ||
        !Number.isFinite(nextKw)
    ) {
        report[i].calculatedKwh = null;
        continue;
    }

    report[i].calculatedKwh =
        Number(
            (
                ((currentKw + nextKw) / 2) * 0.25
            ).toFixed(2)
        );
}

     // =====================================================
// BTPS - MERGE WATCHER ROWS INTO REPORT
// =====================================================

// Add exact watcher event rows
if (watcherRows.length > 0) {

    report.push(...watcherRows);

    // Sort all rows by time
    report.sort((a, b) =>
        a.time.localeCompare(b.time)
    );
}


// =====================================================
// RECALCULATE IRRADIATION INTERVAL
// BASED ON ACTUAL TIME DIFFERENCE
// =====================================================

for (let i = 0; i < report.length; i++) {

    const current = report[i];
    const next = report[i + 1];

    current.ghiIrradiationInterval = null;
    current.giiIrradiationInterval = null;

    if (!next) continue;

    const [ch, cm] =
        current.time.split(":").map(Number);

    const [nh, nm] =
        next.time.split(":").map(Number);

    const currentMinutes = ch * 60 + cm;
    const nextMinutes = nh * 60 + nm;

    const intervalHours =
        (nextMinutes - currentMinutes) / 60;

    if (
        intervalHours <= 0 ||
        intervalHours > 1
    ) {
        continue;
    }

    // GHI
    if (
        current.ghi !== null &&
        current.ghi !== undefined &&
        next.ghi !== null &&
        next.ghi !== undefined
    ) {
        current.ghiIrradiationInterval =
            Number(
                (
                    (
                        (Number(current.ghi) +
                         Number(next.ghi)) / 2
                    ) * intervalHours
                ).toFixed(2)
            );
    }

    // GII
    if (
        current.gii !== null &&
        current.gii !== undefined &&
        next.gii !== null &&
        next.gii !== undefined
    ) {
        current.giiIrradiationInterval =
            Number(
                (
                    (
                        (Number(current.gii) +
                         Number(next.gii)) / 2
                    ) * intervalHours
                ).toFixed(2)
            );
    }
}

        // =================================================
        // 9. TOTAL INVERTER ENERGY INTERVAL
        // =================================================

        const totalInverterEnergyInterval =
            Number(
                report
                    .reduce(
                        (
                            sum,
                            row
                        ) =>
                            sum +
                            Number(
                                row.inverterEnergyInterval ||
                                0
                            ),
                        0
                    )
                    .toFixed(2)
            );

// =====================================================
// BTPS PGT START
// WATCHER PRIORITY, OTHERWISE FIRST GHI >= 750
// =====================================================

// First GHI >= 750 row
const firstThresholdIndex = report.findIndex(row =>
    row.ghi !== null &&
    row.ghi !== undefined &&
    Number.isFinite(Number(row.ghi)) &&
    Number(row.ghi) >= 750 &&
    row.inverterEnergy !== null &&
    row.inverterEnergy !== undefined
);

// Watcher event takes priority.
// If watcher is unavailable, use first GHI >= 750 row.
const pgtStartRow = watcherStartRow ||
    (
        firstThresholdIndex >= 0
            ? report[firstThresholdIndex]
            : null
    );

// Find exact start index in report
const pgtStartIndex = pgtStartRow
    ? report.findIndex(row =>
        row.time === pgtStartRow.time &&
        (
            pgtStartRow.isPgtStart === true
                ? row.isPgtStart === true
                : !row.isPgtStart
        )
    )
    : -1;


// =====================================================
// BTPS PGT END
// EXACT START + 3 HOURS
// NEAREST VALID INVERTER ROW WITHIN 15 MINUTES
// =====================================================

let pgtEndRow = null;
let pgtEndIndex = -1;

if (pgtStartIndex >= 0 && pgtStartRow) {

    const startTime = String(pgtStartRow.time).substring(0, 5);
    const [startHour, startMinute] = startTime.split(":").map(Number);

    const startMinutes = startHour * 60 + startMinute;
    const targetMinutes = startMinutes + 180;

    let closestDifference = Infinity;

    report.forEach((row, index) => {

        // Only rows after the PGT start
        if (index <= pgtStartIndex || row.isPgtStart === true) {
            return;
        }

        if (
            row.inverterEnergy === null ||
            row.inverterEnergy === undefined ||
            !Number.isFinite(Number(row.inverterEnergy))
        ) {
            return;
        }

        const rowTime = String(row.time || "").substring(0, 5);
        const [hour, minute] = rowTime.split(":").map(Number);

        if (
            !Number.isFinite(hour) ||
            !Number.isFinite(minute)
        ) {
            return;
        }

        const rowMinutes = hour * 60 + minute;

        const difference = Math.abs(rowMinutes - targetMinutes);

        if (
            rowMinutes >= startMinutes &&
            difference <= 15 &&
            difference < closestDifference
        ) {
            closestDifference = difference;
            pgtEndRow = row;
            pgtEndIndex = index;
        }
    });
}


// =====================================================
// 12. PGT REPORT RANGE
// =====================================================

let pgtReport = [];

if (
    pgtStartIndex >= 0 &&
    pgtEndIndex >= pgtStartIndex
) {

    pgtReport =
        report.slice(
            pgtStartIndex,
            pgtEndIndex + 1
        );

}

// =====================================================
// 13. TOTAL POA IRRADIATION
// OLD EXCEL METHOD
// SUM OF 15-MINUTE GII INTERVALS
// =====================================================

const totalPoaIrradiation =
    Number(
        pgtReport
            .reduce(
                (sum, row) =>
                    sum +
                    Number(
                        row.giiIrradiationInterval || 0
                    ),
                0
            )
            .toFixed(2)
    );
        // =================================================
        // 14. INITIAL INVERTER ENERGY
        // =================================================

        const initialInverterEnergy =
            pgtStartRow &&
            pgtStartRow.inverterEnergy !== null &&
            pgtStartRow.inverterEnergy !== undefined
                ? Number(
                    Number(
                        pgtStartRow.inverterEnergy
                    ).toFixed(2)
                )
                : null;


        // =================================================
        // 15. FINAL INVERTER ENERGY
        // =================================================

        const finalInverterEnergy =
            pgtEndRow &&
            pgtEndRow.inverterEnergy !== null &&
            pgtEndRow.inverterEnergy !== undefined
                ? Number(
                    Number(
                        pgtEndRow.inverterEnergy
                    ).toFixed(2)
                )
                : null;


        // =================================================
        // 16. TEST START / END
        // =================================================

        const testStartDateTime =
            pgtStartRow
                ? `${date} ${pgtStartRow.time}`
                : null;


        const testEndDateTime =
            pgtEndRow
                ? `${date} ${pgtEndRow.time}`
                : null;


        // =================================================
        // 17. TOTAL AC ENERGY
        // =================================================

        const totalAcEnergyGenerated =
            initialInverterEnergy !== null &&
            finalInverterEnergy !== null
                ? Number(
                    (
                        finalInverterEnergy -
                        initialInverterEnergy
                    ).toFixed(2)
                )
                : null;


        // =================================================
        // 18. DIFFERENTIAL ENERGY
        // =================================================

        const differentialEnergy =
            0;


        // =================================================
        // 19. REFERENCE YIELD
        // =================================================

        const referenceYield =
            Number(
                (
                    totalPoaIrradiation /
                    1000
                ).toFixed(5)
            );


        // =================================================
        // 20. FINAL YIELD
        //
        // Selected building:
        // selected building capacity
        //
        // Consolidated:
        // total BTPS capacity
        // =================================================

        const calculationCapacity =
            selectedStationId
                ? (
                    btpsStationDetails[0]
                        ?.installedDcCapacity
                    ?? null
                )
                : totalBTPSInstalledDcCapacity;


        const finalYield =
            totalAcEnergyGenerated !== null &&
            calculationCapacity !== null &&
            calculationCapacity > 0
                ? Number(
                    (
                        (
                            totalAcEnergyGenerated -
                            differentialEnergy
                        )
                        /
                        calculationCapacity
                    ).toFixed(3)
                )
                : null;


        // =================================================
        // 21. PERFORMANCE RATIO
        // =================================================

        const performanceRatio =
            finalYield !== null &&
            referenceYield !== null &&
            referenceYield !== 0
                ? Number(
                    (
                        (
                            finalYield /
                            referenceYield
                        )
                        * 100
                    ).toFixed(2)
                )
                : null;

               

        // =================================================
        // 22. GUARANTEED PR
        // =================================================

        const guaranteedPr =
            75;


        // =================================================
        // 23. PASS / FAIL
        //
        // Kept for individual PGT report compatibility.
        // Summary will NOT display this.
        // =================================================

        const pgtResult =
            performanceRatio !== null
                ? (
                    performanceRatio >=
                    guaranteedPr
                        ? "PASS"
                        : "FAIL"
                )
                : "PENDING";


        // =================================================
        // 24. TOTAL POA kWh/m²
        // =================================================

        const totalPoaKwh =
            Number(
                (
                    totalPoaIrradiation /
                    1000
                ).toFixed(5)
            );


        // =================================================
        // RESPONSE DETAILS
        // =================================================

        const selectedStationDetails =
            btpsStationDetails[0];


        const responseStationId =
            selectedStationId
                ? Number(
                    selectedStationId
                )
                : "BTPS";


        const responseBuildingName =
            selectedStationId
                ? selectedStationDetails
                    .buildingName
                : "BTPS RTS";


        // =================================================
        // FINAL RESPONSE
        // =================================================

        return {

            station: {

                stationId:
                    responseStationId,

                buildingName:
                    responseBuildingName,

                campus:
                    "BTPS",

                installedDcCapacity:
                    calculationCapacity

            },


            rows:
                report,

                pgtRows:
    pgtReport,


            totals: {

                inverterEnergyInterval:
                    totalInverterEnergyInterval,

                netExportEnergyInterval:
                    null,

                poaIrradiationInterval:
                    totalPoaIrradiation

            },


            pgtCalculation: {

                buildingName:
                    responseBuildingName,

                stationId:
                    responseStationId,

                installedDcCapacity:
                    calculationCapacity,

                testStartDateTime,

                testEndDateTime,

                totalPoaIrradiation:
                    totalPoaKwh,

                initialInverterEnergy,

                finalInverterEnergy,

                totalAcEnergyGenerated,

                differentialEnergy,

                referenceYield,

                finalYield,

                performanceRatio,

                guaranteedPr,

                pgtResult

            }

        };

    }
    catch (err) {

        console.error(
            "BTPS PGT Report Error:",
            err
        );

        throw err;

    }

}


// =====================================================
// GET ALL BTPS BUILDINGS FOR PGT
// =====================================================

async function getBTPSPgtStations() {

    try {

        const stations =
            await getBTPSStations();


        const result =
            stations.map(
                building => {

                    const stationId =
                        Number(
                            building.stationId ||
                            building.id
                        );


                    const buildingName =
                        String(
                            building.name || ""
                        ).trim();


                    const installedDcCapacity =
                        getBTPSInstalledDcCapacity(
                            buildingName
                        );


                    return {

                        stationId,

                        buildingName,

                        campus:
                            "BTPS",

                        installedDcCapacity

                    };

                }
            )
            .filter(
                station =>
                    station.installedDcCapacity !== null &&
                    station.installedDcCapacity > 0
            );


        return result;

    }
    catch (err) {

        console.error(
            "PGT BTPS STATIONS ERROR:",
            err.message
        );

        throw err;

    }

}


// =====================================================
// BTPS PGT SUMMARY REPORT
//
// Building Name + Performance Ratio ONLY
// =====================================================

async function getBTPSPgtSummary(
    date,
    fromTime,
    toTime
) {

    try {

        console.log(
            "========================================"
        );

        console.log(
            "BTPS PGT SUMMARY REPORT START"
        );


        // =================================================
        // 1. GET ALL BTPS BUILDINGS
        // =================================================

        const stations =
            await getBTPSPgtStations();


        // =================================================
        // 2. CALCULATE PGT FOR EACH BUILDING
        // =================================================

        const results =
            await Promise.allSettled(

                stations.map(
                    async station => {

                        try {

                            const report =
                                await getBTPSPgtReport(
                                    date,
                                    fromTime,
                                    toTime,
                                    station.stationId
                                );


                            const calculation =
                                report?.pgtCalculation;


                            return {

                                stationId:
                                    station.stationId,

                                buildingName:
                                    station.buildingName,

                                performanceRatio:
                                    calculation
                                        ?.performanceRatio
                                    ?? null

                            };

                        }
                        catch (err) {

                            console.error(
                                "BTPS SUMMARY BUILDING ERROR:",
                                station.buildingName,
                                err.message
                            );


                            return {

                                stationId:
                                    station.stationId,

                                buildingName:
                                    station.buildingName,

                                performanceRatio:
                                    null

                            };

                        }

                    }
                )

            );


        // =================================================
        // 3. CONVERT RESULTS
        // =================================================

        const summary =
            results.map(
                result => {

                    if (
                        result.status ===
                        "fulfilled"
                    ) {

                        return result.value;

                    }


                    return {

                        stationId:
                            null,

                        buildingName:
                            "Unknown",

                        performanceRatio:
                            null

                    };

                }
            );


        // =================================================
        // 4. SORT BY BUILDING NAME
        // =================================================

        summary.sort(
            (a, b) =>
                String(
                    a.buildingName
                ).localeCompare(
                    String(
                        b.buildingName
                    )
                )
        );


        // =================================================
        // 5. FINAL RESPONSE
        // =================================================

        return {

            campus:
                "BTPS",

            date,

            fromTime,

            toTime,

            guaranteedPr:
                75,

            totalBuildings:
                summary.length,

            buildings:
                summary

        };

    }
    catch (err) {

        console.error(
            "BTPS PGT SUMMARY ERROR:",
            err
        );

        throw err;

    }

}

// =====================================================
// GET ALL NTPL BUILDINGS FOR PGT DROPDOWN
// =====================================================

async function getNTPLPgtStations() {

    try {

        const stations =
            await getStations();

        const result =
            stations
                .filter(station => {

                    const name =
                        String(
                            station.name || ""
                        ).trim();

                    return name
                        .toUpperCase()
                        .includes("NTPL");

                })
                .map(station => ({

                    stationId:
                        Number(
                            station.id
                        ),

                    buildingName:
                        String(
                            station.name || ""
                        ).trim(),

                    campus:
                        "NTPL"

                }));


      


        return result;

    }
    catch (err) {

        console.error(
            "PGT NTPL STATIONS ERROR:",
            err.message
        );

        throw err;

    }

}

// =====================================================
// NTPL PGT CAPACITY MAP
// =====================================================

const ntplCapacityMap = {

    "NTPLSTORMWATER": 20.34,
  "NTPLPARKINGSHED": 118.65,
  "NTPLAOBUILDING":50.85,
  "NTPLSERVICEBUILDING":110.74
};


// =====================================================
// GET NTPL INSTALLED DC CAPACITY
// =====================================================

function getNTPLInstalledDcCapacity(buildingName) {

    const key =
        normalizeBuildingName(buildingName);

    const capacity =
        ntplCapacityMap[key];

    if (
        capacity === undefined ||
        capacity === null
    ) {

        console.warn(
            "⚠️ NTPL PGT CAPACITY NOT FOUND",
            {
                buildingName,
                normalizedKey: key
            }
        );

        return null;
    }

    return Number(capacity);
}

// =====================================================
// NTPL PGT COMBINED REPORT
// Same PGT calculation logic as NUPPL / BTPS
// =====================================================

async function getNTPLPgtReport(
    date,
    fromTime,
    toTime,
    selectedStationId = null
) {

    try {

        


        // =================================================
        // 1. GET ALL NTPL STATIONS
        // =================================================

        const ntplStations =
            await getStations();


        const filteredStations =
            ntplStations
                .filter(station => {

                    const name =
                        String(
                            station.name || ""
                        )
                        .trim()
                        .toUpperCase();

                    return name.includes("NTPL");

                });


        // =================================================
        // 2. SELECTED BUILDING
        // =================================================

        let reportStations =
            filteredStations;


        if (selectedStationId) {

            reportStations =
                filteredStations.filter(
                    building =>
                        Number(
                            building.id
                        ) ===
                        Number(
                            selectedStationId
                        )
                );


            if (!reportStations.length) {

                throw new Error(
                    `NTPL station not found: ${selectedStationId}`
                );

            }

        }


        if (!reportStations.length) {

            throw new Error(
                "No NTPL station found"
            );

        }



        // =================================================
// 3. BUILD NTPL STATION DETAILS WITH MANUAL CAPACITY
// =================================================

const ntplStationDetails =
    reportStations.map(station => {

        const buildingName =
            String(
                station.name || ""
            ).trim();

        const installedDcCapacity =
            getNTPLInstalledDcCapacity(
                buildingName
            );

        return {
            stationId:
                Number(station.id),

            buildingName,

            installedDcCapacity
        };
    });


// =================================================
// CHECK MANUAL CAPACITY
// =================================================

for (const station of ntplStationDetails) {

    if (
        station.installedDcCapacity === null ||
        station.installedDcCapacity === undefined
    ) {

        throw new Error(
            `NTPL capacity not configured for building: ${station.buildingName}`
        );

    }

   
}

       

        const totalNTPLInstalledDcCapacity =
            Number(
                ntplStationDetails
                    .reduce(
                        (
                            sum,
                            station
                        ) =>
                            sum +
                            station.installedDcCapacity,
                        0
                    )
                    .toFixed(2)
            );


        // =================================================
        // 4. GET INVERTER DATA
        // =================================================

        const stationReports =
            await Promise.all(

                reportStations.map(
                    async building => {

                        const stationId =
                            Number(
                                building.id
                            );


                        const data =
                            await getPgtInverterEnergy(
                                stationId,
                                date
                            );


                        return {

                            stationId,

                            buildingName:
                                building.name,

                            data

                        };

                    }
                )

            );


       
const combinedTimeMap = {};

for (const stationReport of stationReports) {
    for (const row of stationReport.data) {
        if (!row || !row.time) continue;

        const time = String(row.time).substring(0, 5);

        if (time < fromTime || time > toTime) continue;

        const energy = Number(row.inverterEnergy);
        const power = Number(row.inverterPowerKw);

        if (!Number.isFinite(energy)) continue;

        if (!combinedTimeMap[time]) {
            combinedTimeMap[time] = {
                energy: 0,
                power: 0
            };
        }

        combinedTimeMap[time].energy += energy;

        if (Number.isFinite(power)) {
            combinedTimeMap[time].power += power;
        }
    }
}

const combinedInverterData = Object.keys(combinedTimeMap)
    .sort()
    .map(time => ({
        time: `${date} ${time}:00`,
        inverterEnergy: Number(combinedTimeMap[time].energy.toFixed(2)),
        inverterPowerKw: Number(combinedTimeMap[time].power.toFixed(2))
    }));


        // =================================================
        // 7. GET NTPL WEATHER DATA
        //
        // weather_logs
        // campus = NTPL
        //
        // irradiance          -> GHI
        // inclined_irradiance -> GII
        // temperature         -> Module Temperature
        // =================================================

      const weatherResult =
    await db.query(
        `
        SELECT
            to_char(
                to_timestamp(mqtt_timestamp / 1000)
                    AT TIME ZONE 'Asia/Kolkata',
                'YYYY-MM-DD HH24:MI:SS'
            ) AS time,

            irradiance,
            temperature,
            inclined_irradiance,
             cumulative_irradiance,
            inclined_cumulative,
            is_pgt_start

        FROM weather_logs

        WHERE campus = 'NTPL'

        AND inclined_irradiance > 0

        AND DATE(
            to_timestamp(mqtt_timestamp / 1000)
                AT TIME ZONE 'Asia/Kolkata'
        ) = $1::date

        ORDER BY mqtt_timestamp ASC
        `,
        [date]
    );

        // =================================================
        // 8. CONVERT WEATHER DATA
        // =================================================

        const weatherData =
            weatherResult.rows.map(
                row => ({

                    time:
                        row.time,

                    ghi:
                        row.irradiance !== null &&
                        row.irradiance !== undefined
                            ? Number(
                                row.irradiance
                            )
                            : null,

                    gii:
                        row.inclined_irradiance !== null &&
                        row.inclined_irradiance !== undefined
                            ? Number(
                                row.inclined_irradiance
                            )
                            : null,

                    moduleTemp:
                        row.temperature !== null &&
                        row.temperature !== undefined
                            ? Number(
                                row.temperature
                            )
                            : null,

                    cumulative:
                        row.cumulative_irradiance !== null &&
                        row.cumulative_irradiance !== undefined
                            ? Number(
                                row.cumulative_irradiance
                            )
                            : null,

                    inclinedCumulative:
                        row.inclined_cumulative !== null &&
                        row.inclined_cumulative !== undefined
                            ? Number(
                                row.inclined_cumulative
                            )
                            : null,
                                                isPgtStart:
                        row.is_pgt_start === true

                })
            );


        // =================================================
        // 9. COMBINE INVERTER + WEATHER
        // =================================================

        const report = [];


        for (
            const inverterRow
            of combinedInverterData
        ) {

            const targetTime =
                String(
                    inverterRow.time
                )
                .substring(
                    11,
                    16
                );


            const targetParts =
                targetTime.split(":");


            const targetMinutes =
                (
                    Number(
                        targetParts[0]
                    ) * 60
                )
                +
                Number(
                    targetParts[1]
                );


            let nearestWeather =
                null;

            let minDifference =
                Infinity;


            // =================================================
            // FIND NEAREST WEATHER
            // =================================================

            for (
                const weatherRow
                of weatherData
            ) {

                if (
                    !weatherRow.time
                ) {
                    continue;
                }


                const weatherTime =
                    weatherRow.time
                        .split(" ")[1]
                        .substring(
                            0,
                            5
                        );


                const weatherParts =
                    weatherTime.split(":");


                const weatherMinutes =
                    (
                        Number(
                            weatherParts[0]
                        ) * 60
                    )
                    +
                    Number(
                        weatherParts[1]
                    );


                const difference =
                    Math.abs(
                        targetMinutes -
                        weatherMinutes
                    );


                if (
                    difference <
                    minDifference
                ) {

                    minDifference =
                        difference;

                    nearestWeather =
                        weatherRow;

                }

            }


            // =================================================
            // WEATHER WITHIN 10 MINUTES
            // =================================================

            if (
                nearestWeather &&
                minDifference <= 10
            ) {

                report.push({

                    date,

                    time:
                        targetTime,

                    ghi:
                        nearestWeather.ghi,

                    gii:
                        nearestWeather.gii,

                    moduleTemp:
                        nearestWeather.moduleTemp,

                    inverterEnergy:
                        inverterRow.inverterEnergy,

                        inverterPowerKw:
    inverterRow.inverterPowerKw,

                    inverterEnergyInterval:
                        null,

                    netMeterReading:
                        null,

                    netExportEnergyInterval:
                        null,

                    ghiIrradiationInterval:
                        null,

                    giiIrradiationInterval:
                        null

                });

            }
            else {

                report.push({

                    date,

                    time:
                        targetTime,

                    ghi:
                        null,

                    gii:
                        null,

                    moduleTemp:
                        null,

                    inverterEnergy:
                        inverterRow.inverterEnergy,

                    inverterEnergyInterval:
                        null,

                    netMeterReading:
                        null,

                    netExportEnergyInterval:
                        null,

                    ghiIrradiationInterval:
                        null,

                    giiIrradiationInterval:
                        null

                });

            }

        }

         // =====================================================
// PGT WATCHER ROWS
// EXACT is_pgt_start TIME
// FIND NEAREST INVERTER SNAPSHOT WITHIN 15 MINUTES
// =====================================================

const watcherRows = [];

let watcherStartRow = null;

for (const weatherRow of weatherData) {

    if (weatherRow.isPgtStart !== true) {
        continue;
    }

    const watcherTime =
        String(weatherRow.time).substring(11, 16);

    if (
        watcherTime < fromTime ||
        watcherTime > toTime
    ) {
        continue;
    }

    const watcherParts = watcherTime.split(":");

    const watcherMinutes =
        Number(watcherParts[0]) * 60 +
        Number(watcherParts[1]);

    let nearestInverter = null;
    let minDifference = Infinity;

    for (const inverterRow of combinedInverterData) {

        const inverterTime =
            String(inverterRow.time).substring(11, 16);

        const inverterParts = inverterTime.split(":");

        const inverterMinutes =
            Number(inverterParts[0]) * 60 +
            Number(inverterParts[1]);

        const difference =
            Math.abs(watcherMinutes - inverterMinutes);

        if (difference < minDifference) {
            minDifference = difference;
            nearestInverter = inverterRow;
        }
    }

    if (
        !nearestInverter ||
        minDifference > 15
    ) {
        continue;
    }

    const watcherRow = {

        date,

        time: watcherTime,

        ghi: weatherRow.ghi,

        gii: weatherRow.gii,

        moduleTemp: weatherRow.moduleTemp,

        inverterEnergy:
            nearestInverter.inverterEnergy,

        inverterPowerKw:
            nearestInverter.inverterPowerKw,

        inverterEnergyInterval: null,

        netMeterReading: null,

        netExportEnergyInterval: null,

        ghiIrradiationInterval: null,

        giiIrradiationInterval: null,

        calculatedKwh: null,

        isPgtStart: true
    };

    watcherRows.push(watcherRow);

    if (!watcherStartRow) {
        watcherStartRow = watcherRow;
    }
}

        // =================================================
        // 10. INVERTER ENERGY INTERVAL
        // =================================================

        let previousInverterEnergy =
            null;


        for (
            const row
            of report
        ) {

            if (
                previousInverterEnergy !== null &&
                row.inverterEnergy !== null &&
                row.inverterEnergy !== undefined
            ) {

                row.inverterEnergyInterval =
                    Number(
                        (
                            Number(
                                row.inverterEnergy
                            )
                            -
                            Number(
                                previousInverterEnergy
                            )
                        )
                        .toFixed(2)
                    );


                // Meter reset protection

                if (
                    row.inverterEnergyInterval < 0
                ) {

                    row.inverterEnergyInterval =
                        0;

                }

            }


            previousInverterEnergy =
                row.inverterEnergy;

        }


        // =================================================
        // 11. IRRADIATION INTERVAL
        //
        // SAME PGT FORMULA
        //
        // ((CURRENT + NEXT) / 2) * 0.25
        // =================================================

        for (
            let i = 0;
            i < report.length - 1;
            i++
        ) {

            const current =
                report[i];

            const next =
                report[i + 1];


            // =================================================
            // GHI
            // =================================================

            if (
                current.ghi !== null &&
                current.ghi !== undefined &&
                next.ghi !== null &&
                next.ghi !== undefined
            ) {

                current.ghiIrradiationInterval =
                    Number(
                        (
                            (
                                Number(
                                    current.ghi
                                )
                                +
                                Number(
                                    next.ghi
                                )
                            )
                            / 2
                            * 0.25
                        )
                        .toFixed(2)
                    );

            }


            // =================================================
            // GII
            // =================================================

            if (
                current.gii !== null &&
                current.gii !== undefined &&
                next.gii !== null &&
                next.gii !== undefined
            ) {

                current.giiIrradiationInterval =
                    Number(
                        (
                            (
                                Number(
                                    current.gii
                                )
                                +
                                Number(
                                    next.gii
                                )
                            )
                            / 2
                            * 0.25
                        )
                        .toFixed(2)
                    );

            }

        }


        // =================================================
        // 12. LAST ROW INTERVAL = NULL
        // =================================================

        if (
            report.length > 0
        ) {

            report[
                report.length - 1
            ].ghiIrradiationInterval =
                null;


            report[
                report.length - 1
            ].giiIrradiationInterval =
                null;

        }
        
// =====================================================
// CALCULATED ENERGY (kWh)
// SAME AS NLCIL
// ((CURRENT kW + NEXT kW) / 2) * 0.25
// =====================================================

for (let i = 0; i < report.length; i++) {

    const currentPower =
        report[i].inverterPowerKw;

    const nextPower =
        report[i + 1]?.inverterPowerKw;

    if (
        i === report.length - 1 ||
        currentPower === null ||
        currentPower === undefined ||
        nextPower === null ||
        nextPower === undefined
    ) {
        report[i].calculatedKwh = null;
        continue;
    }

    const currentKw = Number(currentPower);
    const nextKw = Number(nextPower);

    if (
        !Number.isFinite(currentKw) ||
        !Number.isFinite(nextKw)
    ) {
        report[i].calculatedKwh = null;
        continue;
    }

    report[i].calculatedKwh =
        Number(
            (
                ((currentKw + nextKw) / 2) * 0.25
            ).toFixed(2)
        );
}

     
// =====================================================
// MERGE PGT WATCHER ROWS INTO REPORT
// AFTER INVERTER ENERGY CALCULATION
// =====================================================

if (watcherRows.length > 0) {

    report.push(...watcherRows);

    report.sort((a, b) =>
        a.time.localeCompare(b.time)
    );
}


// =====================================================
// RECALCULATE GHI / GII IRRADIATION INTERVAL
// USING ACTUAL TIME DIFFERENCE
// =====================================================

for (let i = 0; i < report.length - 1; i++) {

    const current = report[i];
    const next = report[i + 1];

    const currentDateTime =
        new Date(`${date} ${current.time}`).getTime();

    const nextDateTime =
        new Date(`${date} ${next.time}`).getTime();

    const elapsedHours =
        (nextDateTime - currentDateTime) / 3600000;

    if (
        elapsedHours <= 0 ||
        elapsedHours > 1
    ) {
        current.ghiIrradiationInterval = null;
        current.giiIrradiationInterval = null;
        continue;
    }

    if (
        current.ghi !== null &&
        current.ghi !== undefined &&
        next.ghi !== null &&
        next.ghi !== undefined
    ) {
        current.ghiIrradiationInterval =
            Number(
                (
                    ((Number(current.ghi) + Number(next.ghi)) / 2) *
                    elapsedHours
                ).toFixed(2)
            );
    } else {
        current.ghiIrradiationInterval = null;
    }

    if (
        current.gii !== null &&
        current.gii !== undefined &&
        next.gii !== null &&
        next.gii !== undefined
    ) {
        current.giiIrradiationInterval =
            Number(
                (
                    ((Number(current.gii) + Number(next.gii)) / 2) *
                    elapsedHours
                ).toFixed(2)
            );
    } else {
        current.giiIrradiationInterval = null;
    }
}

if (report.length > 0) {

    report[report.length - 1].ghiIrradiationInterval = null;

    report[report.length - 1].giiIrradiationInterval = null;
}

        // =================================================
        // 13. TOTAL INVERTER ENERGY
        // =================================================

        const totalInverterEnergyInterval =
            Number(
                report
                    .reduce(
                        (
                            sum,
                            row
                        ) =>
                            sum +
                            Number(
                                row.inverterEnergyInterval ||
                                0
                            ),
                        0
                    )
                    .toFixed(2)
            );


// =====================================================
// NTPL PGT START
// WATCHER PRIORITY, OTHERWISE FIRST GHI >= 750
// =====================================================

const firstThresholdIndex = report.findIndex(row =>
    row.ghi !== null &&
    row.ghi !== undefined &&
    Number.isFinite(Number(row.ghi)) &&
    Number(row.ghi) >= 750 &&
    row.inverterEnergy !== null &&
    row.inverterEnergy !== undefined &&
    Number.isFinite(Number(row.inverterEnergy))
);

const pgtStartRow = watcherStartRow ||
    (
        firstThresholdIndex >= 0
            ? report[firstThresholdIndex]
            : null
    );

const pgtStartIndex = pgtStartRow
    ? report.findIndex(row =>
        row.time === pgtStartRow.time &&
        (
            pgtStartRow.isPgtStart === true
                ? row.isPgtStart === true
                : !row.isPgtStart
        )
    )
    : -1;


// =====================================================
// NTPL PGT END
// START + 3 HOURS
// NEAREST VALID INVERTER ROW WITHIN 15 MINUTES
// =====================================================

let pgtEndIndex = -1;

if (pgtStartIndex >= 0 && pgtStartRow) {

    const startTime =
        String(pgtStartRow.time).substring(0, 5);

    const [startHour, startMinute] =
        startTime.split(":").map(Number);

    const startMinutes =
        startHour * 60 + startMinute;

    const targetMinutes =
        startMinutes + 180;

    let closestDifference = Infinity;

    report.forEach((row, index) => {

        if (
            index <= pgtStartIndex ||
            row.isPgtStart === true ||
            row.inverterEnergy === null ||
            row.inverterEnergy === undefined ||
            !Number.isFinite(Number(row.inverterEnergy))
        ) {
            return;
        }

        const rowTime =
            String(row.time || "").substring(0, 5);

        const [hour, minute] =
            rowTime.split(":").map(Number);

        if (
            !Number.isFinite(hour) ||
            !Number.isFinite(minute)
        ) {
            return;
        }

        const rowMinutes =
            hour * 60 + minute;

        const difference =
            Math.abs(rowMinutes - targetMinutes);

        if (
            rowMinutes >= startMinutes &&
            difference <= 15 &&
            difference < closestDifference
        ) {
            closestDifference = difference;
            pgtEndIndex = index;
        }
    });
}

const pgtEndRow =
    pgtEndIndex >= 0
        ? report[pgtEndIndex]
        : null;



        // =================================================
        // 16. PGT REPORT RANGE
        // =================================================

        let pgtReport =
            report;


        if (
            pgtStartIndex >= 0 &&
            pgtEndIndex >= pgtStartIndex
        ) {

            pgtReport =
                report.slice(
                    pgtStartIndex,
                    pgtEndIndex + 1
                );

        }


        // =================================================
        // 17. TOTAL POA / GII
        // =================================================

        const totalPoaIrradiation =
            Number(
                pgtReport
                    .reduce(
                        (
                            sum,
                            row
                        ) =>
                            sum +
                            Number(
                                row.giiIrradiationInterval ||
                                0
                            ),
                        0
                    )
                    .toFixed(2)
            );


        // =================================================
        // 18. INITIAL INVERTER ENERGY
        // =================================================

        const initialInverterEnergy =
            pgtStartRow &&
            pgtStartRow.inverterEnergy !== null &&
            pgtStartRow.inverterEnergy !== undefined

                ? Number(
                    Number(
                        pgtStartRow.inverterEnergy
                    )
                    .toFixed(2)
                )

                : null;


        // =================================================
        // 19. FINAL INVERTER ENERGY
        // =================================================

        const finalInverterEnergy =
            pgtEndRow &&
            pgtEndRow.inverterEnergy !== null &&
            pgtEndRow.inverterEnergy !== undefined

                ? Number(
                    Number(
                        pgtEndRow.inverterEnergy
                    )
                    .toFixed(2)
                )

                : null;


        // =================================================
        // 20. TEST START / END
        // =================================================

        const testStartDateTime =
            pgtStartRow
                ? `${date} ${pgtStartRow.time}`
                : null;


        const testEndDateTime =
            pgtEndRow
                ? `${date} ${pgtEndRow.time}`
                : null;


        // =================================================
        // 21. TOTAL AC ENERGY
        // =================================================

        const totalAcEnergyGenerated =
            initialInverterEnergy !== null &&
            finalInverterEnergy !== null

                ? Number(
                    (
                        finalInverterEnergy -
                        initialInverterEnergy
                    )
                    .toFixed(2)
                )

                : null;


        // =================================================
        // 22. DIFFERENTIAL ENERGY
        // =================================================

        const differentialEnergy =
            0;


        // =================================================
        // 23. REFERENCE YIELD
        // =================================================

        const referenceYield =
            Number(
                (
                    totalPoaIrradiation /
                    1000
                )
                .toFixed(5)
            );


        // =================================================
        // 24. FINAL YIELD
        // =================================================

        const finalYield =
            totalAcEnergyGenerated !== null &&
            totalNTPLInstalledDcCapacity > 0

                ? Number(
                    (
                        (
                            totalAcEnergyGenerated -
                            differentialEnergy
                        )
                        /
                        totalNTPLInstalledDcCapacity
                    )
                    .toFixed(3)
                )

                : null;


        // =================================================
        // 25. PERFORMANCE RATIO
        // =================================================

        const performanceRatio =
            finalYield !== null &&
            referenceYield !== null &&
            referenceYield !== 0

                ? Number(
                    (
                        (
                            finalYield /
                            referenceYield
                        )
                        * 100
                    )
                    .toFixed(2)
                )

                : null;


        // =================================================
        // 26. GUARANTEED PR
        // =================================================

        const guaranteedPr =
            75;


        // =================================================
        // 27. PASS / FAIL
        // =================================================

        const pgtResult =
            performanceRatio !== null

                ? (
                    performanceRatio >=
                    guaranteedPr

                        ? "PASS"

                        : "FAIL"
                )

                : "PENDING";


        // =================================================
        // 28. TOTAL POA kWh/m²
        // =================================================

        const totalPoaKwh =
            Number(
                (
                    totalPoaIrradiation /
                    1000
                )
                .toFixed(5)
            );


        // =================================================
        // 29. RESPONSE DETAILS
        // =================================================

        const selectedStationDetails =
            ntplStationDetails[0];


        const responseStationId =
            selectedStationId
                ? Number(
                    selectedStationId
                )
                : "NTPL";


        const responseBuildingName =
            selectedStationId
                ? selectedStationDetails
                    .buildingName
                : "NTPL RTS";


        // =================================================
        // 30. FINAL RESPONSE
        // =================================================

        return {

            station: {

                stationId:
                    responseStationId,

                buildingName:
                    responseBuildingName,

                campus:
                    "NTPL",

                installedDcCapacity:
                    totalNTPLInstalledDcCapacity

            },


           rows:
    report,

pgtRows:
    pgtReport,


            totals: {

                inverterEnergyInterval:
                    totalInverterEnergyInterval,

                netExportEnergyInterval:
                    null,

                poaIrradiationInterval:
                    totalPoaIrradiation

            },


            pgtCalculation: {

                buildingName:
                    responseBuildingName,

                stationId:
                    responseStationId,

                installedDcCapacity:
                    totalNTPLInstalledDcCapacity,

                testStartDateTime,

                testEndDateTime,

                totalPoaIrradiation:
                    totalPoaKwh,

                initialInverterEnergy,

                finalInverterEnergy,

                totalAcEnergyGenerated,

                differentialEnergy,

                referenceYield,

                finalYield,

                performanceRatio,

                guaranteedPr,

                pgtResult

            }

        };

    }
    catch (err) {

        console.error(
            "NTPL PGT Report Error:",
            err
        );

        throw err;

    }

}

// =====================================================
// GET DAILY STATION GENERATION
// Keep Dashboard Yesterday value consistent
// =====================================================

async function getStationDailyGeneration(
    stationId,
    date
) {

    // -------------------------------------------------
    // If selected date is yesterday,
    // use the SAME value already used by Dashboard
    // -------------------------------------------------

  const yesterdayDate = getISTDate(-1);

    if (String(date) === yesterdayDate) {

        return Number(
            await getYesterday(stationId)
        );
    }

    // -------------------------------------------------
    // For other selected dates
    // get exact date generation
    // -------------------------------------------------

    const data = await api(
        "/v1.0/station/history",
        {
            stationId: Number(stationId),
            startAt: date,
            endAt: date,
            granularity: 2
        }
    );

    const items =
        Array.isArray(data?.stationDataItems)
            ? data.stationDataItems
            : [];

    const [year, month, day] =
        String(date).split("-").map(Number);

    const matchedItem =
        items.find(item =>
            Number(item.year) === year &&
            Number(item.month) === month &&
            Number(item.day) === day
        );

    return Number(
        matchedItem?.generationValue || 0
    );
}
// =====================================================
// CAMPUS PGT SUMMARY
// Generation + Performance Ratio + Building Status
// =====================================================

async function getCampusPgtSummary(
    campus,
    date
) {

    const selectedCampus =
        String(campus)
            .trim()
            .toUpperCase();


    // =================================================
    // GET CAMPUS BUILDINGS
    // =================================================

   let stations = [];

if (selectedCampus === "NLCIL") {

    stations = await getNLCILPgtStations();

} else if (selectedCampus === "NUPPL") {

    stations = await getNUPPLPgtStations();

} else if (selectedCampus === "BTPS") {

    stations = await getBTPSPgtStations();

} else if (selectedCampus === "NTPL") {

    stations = await getNTPLPgtStations();

} else {

    throw new Error(
        `Invalid campus: ${selectedCampus}`
    );

}

    // =================================================
    // GET CURRENT BUILDING STATUS
    // =================================================

    const liveBuildings =
        await getSubBuildings();


    // =================================================
// CAMPUS BUILDINGS
// =================================================

const campusStations = stations;

    // =================================================
    // PROCESS EACH BUILDING
    // =================================================

    const buildings =
        await Promise.all(

            campusStations.map(
                async (station) => {

                    let generation = 0;

try {

    generation =
        await getStationDailyGeneration(
            station.stationId,
            date
        );

}
catch (err) {

    console.error(
        "GENERATION ERROR:",
        station.buildingName,
        err.message
    );

}

                    // -------------------------------------
                    // PGT PERFORMANCE RATIO
                    // -------------------------------------

                    let performanceRatio = null;

                    try {

                   let pgt;

if (selectedCampus === "NLCIL") {

    pgt = await getPgtReport(
        station.stationId,
        date,
        "06:00",
        "18:00"
    );

}
else if (selectedCampus === "NUPPL") {

    pgt = await getNUPPLPgtReport(
        date,
        "06:00",
        "18:00",
        station.stationId
    );

}
else if (selectedCampus === "BTPS") {

    pgt = await getBTPSPgtReport(
        date,
        "06:00",
        "18:00",
        station.stationId
    );

}

else if (selectedCampus === "NTPL") {

    pgt = await getNTPLPgtReport(
        date,
        "06:00",
        "18:00",
        station.stationId
    );

}

performanceRatio =
    pgt
        ?.pgtCalculation
        ?.performanceRatio
        ?? null;

                    }
                    catch (err) {

                        console.error(
                            "PGT ERROR:",
                            station.buildingName,
                            err.message
                        );

                    }


                    // -------------------------------------
                    // BUILDING STATUS
                    // -------------------------------------

                    const liveBuilding =
                        liveBuildings.find(
                            building =>
                                String(
                                    building.stationId ||
                                    building.id
                                ) ===
                                String(
                                    station.stationId
                                )
                        );


                    const status =
                        String(
                            liveBuilding?.status ||
                            "UNKNOWN"
                        ).toUpperCase();


                    // -------------------------------------
                    // FINAL BUILDING OBJECT
                    // -------------------------------------

                   return {

    buildingName:
        station.buildingName,

    generation:
        Number(
            generation.toFixed(2)
        ),

    performanceRatio:
        performanceRatio !== null
            ? Number(
                Number(
                    performanceRatio
                ).toFixed(2)
            )
            : null,

    status:
        status,

    installedDcCapacity:
        Number(station.installedDcCapacity || 0)

};
                }
            )

        );


    // =================================================
    // SORT
    // =================================================


// =====================================================
// GROUP INVERTERS INTO SAME BUILDING
// ALL CAMPUSES
// =====================================================

const groupedBuildings = new Map();

buildings.forEach(item => {

    const originalName = String(
        item.buildingName || ""
    ).trim();

    // 1. Remove inverter number
    let baseName = originalName.replace(
        /\(\s*(?:INV|INVERTER)\s*[-_]?\s*\d+\s*\)/gi,
        ""
    );

    // 2. Remove inverter number without brackets
    baseName = baseName.replace(
        /\b(?:INV|INVERTER)\s*[-_]?\s*\d+\b/gi,
        ""
    );

    // 3. Remove capacity (25kw, 50kw etc.)
    baseName = baseName.replace(
        /\b\d+(?:\.\d+)?\s*(?:KW|KWP|MW|WP)\b/gi,
        ""
    );

    // 4. Clean spaces
    baseName = baseName
        .replace(/\s+/g, " ")
        .trim();

        // Fix common building name spelling
baseName = baseName.replace(
    /\bBuliding\b/gi,
    "Building"
);



    // 5. Normalize key
    // Ignore spaces, hyphens and special characters
    const groupKey = baseName
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");

   

    // 6. Create group
    if (!groupedBuildings.has(groupKey)) {

        groupedBuildings.set(groupKey, {
            buildingName: baseName,
            generation: 0,
            weightedPR: 0,
            totalCapacity: 0,
            prSum: 0,
            prCount: 0,
            statuses: []
        });

    }

    const group = groupedBuildings.get(groupKey);

    // 7. Add generation
    group.generation += Number(
        item.generation || 0
    );

    // 8. Performance ratio
    if (item.performanceRatio !== null &&
        item.performanceRatio !== undefined) {

        const capacity = Number(
            item.installedDcCapacity || 0
        );

        group.weightedPR +=
            Number(item.performanceRatio) * capacity;

        group.totalCapacity += capacity;

        group.prSum += Number(
            item.performanceRatio
        );

        group.prCount++;
    }

    // 9. Status
    group.statuses.push(item.status);

});


// =====================================================
// FINAL GROUPED BUILDINGS
// =====================================================

const finalBuildings = Array.from(
    groupedBuildings.values()
).map(item => {

    const performanceRatio =
        item.totalCapacity > 0
            ? item.weightedPR / item.totalCapacity
            : item.prCount > 0
                ? item.prSum / item.prCount
                : null;

    const status =
        item.statuses.includes("ALERT")
            ? "ALERT"
            : item.statuses.includes("ONLINE")
                ? "ONLINE"
                : "OFFLINE";

    return {

        buildingName: item.buildingName,

        generation: Number(
            item.generation.toFixed(2)
        ),

        performanceRatio:
            performanceRatio !== null
                ? Number(performanceRatio.toFixed(2))
                : null,

        status

    };

});


// =====================================================
// SORT BUILDINGS
// =====================================================

finalBuildings.sort(
    (a, b) =>
        a.buildingName.localeCompare(
            b.buildingName
        )
);


    // =================================================
    // RESPONSE
    // =================================================

  return {
    campus: selectedCampus,
    date,
    totalBuildings: finalBuildings.length,
    buildings: finalBuildings
};

}



async function getInverterHistoryForDate(stationId, date) {

    const devices = await getDevices(stationId);

    const inverters = devices.filter(d =>
        d.deviceType === "INVERTER" ||
        d.deviceType === "INV" ||
        d.deviceType === 1
    );

    const results = await Promise.all(
        inverters.map(async (inv, index) => {

            const response = await api(
                "/v1.0/device/history",
                {
                    deviceSn: String(inv.deviceSn),
                    startAt: date,
                    endAt: date,
                    granularity: 1,
                    measurePoints: [
                        "DailyActiveProduction",
                        "TotalActiveACOutputPower"
                    ]
                }
            );

            return (response.dataList || []).map(item => {

                const timestamp = Number(item.time);

                // Deye history timestamp -> IST
                const istDate = new Date(
                    timestamp * 1000 + 5.5 * 60 * 60 * 1000
                );

                const datePart = istDate.toISOString().slice(0, 10);
                const hours = String(istDate.getUTCHours()).padStart(2, "0");
                const minutes = String(istDate.getUTCMinutes()).padStart(2, "0");
                const seconds = String(istDate.getUTCSeconds()).padStart(2, "0");

                const time = `${hours}:${minutes}:${seconds}`;

                // Only selected date, 10 AM to 5 PM
                if (
                    datePart !== date ||
                    time < "10:00:00" ||
                    time > "17:00:00"
                ) {
                    return null;
                }

                const energy = Number(
                    item.itemList?.find(
                        x => x.key === "DailyActiveProduction"
                    )?.value ?? 0
                );

                const powerW = Number(
                    item.itemList?.find(
                        x => x.key === "TotalActiveACOutputPower"
                    )?.value ?? 0
                );

                return {
                    date: datePart,
                    time,
                    inverterName: `INV-${index + 1}`,
                    deviceSn: String(inv.deviceSn),
                    inverterEnergyKwh: energy,
                    inverterPowerKw: Number((powerW / 1000).toFixed(3))
                };
            });
        })
    );

    return results.flat().filter(Boolean).sort(
        (a, b) =>
            a.time.localeCompare(b.time) ||
            a.inverterName.localeCompare(b.inverterName)
    );
}


// ============================================
// FIND DEYE BUILDING FIRST GENERATION DATE
// ============================================


const DEYE_TARGET_STATIONS = [
    { id: 62847751, label: "TPS2 - CWPH Stage2 INV-1" },
    { id: 62876716, label: "TPS2 - CWPH Stage2 INV-2" },
    { id: 62847670, label: "NLCIL-TPS 2 CANTEEN BUILDING" },
    { id: 62845058, label: "NLCIL-L&DC Block 20 (INV-2)" },
    { id: 62847553, label: "NLCIL-NNTPS Service Building" },
    { id: 62847577, label: "NLCIL-NNTPS WCTP Stores" },
    { id: 62847531, label: "NLCIL-NNTPS Salt Storage" },
    { id: 62847440, label: "NLCIL-NNTPS Brine Pit" },
    { id: 61987689, label: "NLCIL-TPS 2 EXPN SCREEN HOUSE A" },
    { id: 61987940, label: "NLCIL-TPS 2 EXPN SCREEN HOUSE B" },
    { id: 62847721, label: "NLCIL-TPS-2 AO BUILDING" },
    { id: 62903850, label: "NLCIL-TPS-2 EXPANSION AO BUILDING" },
    { id: 62834914, label: "NLCIL-L&DC Block-20 (INV-1)" },
    { id: 62847486, label: "NLCIL-NNTPS DM Plant (INV-1)" },
    { id: 62847506, label: "NLCIL-NNTPS DM Plant (INV-2)" },
    { id: 62845062, label: "NLCIL-WTP - Water" }
];

// ============================================
// FIND FIRST DEYE GENERATION DATE
// 2026 ONLY
// ============================================

async function getDeyeBuildingStartDate(
    station,
    displayName = station.name
) {
    try {

        const scanStart = "2026-01-01";
        const today = getISTDate(0);

        let currentStart =
            new Date(scanStart + "T00:00:00Z");

        const finalEnd =
            new Date(today + "T00:00:00Z");

        let firstGenerationDate = null;
        let totalRecords = 0;

        while (currentStart <= finalEnd) {

            let currentEnd = new Date(currentStart);

            // Maximum 31 days per API request
            currentEnd.setUTCDate(
                currentEnd.getUTCDate() + 30
            );

            if (currentEnd > finalEnd) {
                currentEnd = new Date(finalEnd);
            }

            const startAt =
                currentStart.toISOString().slice(0, 10);

            const endAt =
                currentEnd.toISOString().slice(0, 10);

            console.log(
                `DEYE HISTORY: ${displayName} | ${startAt} to ${endAt}`
            );

            const result = await api(
                "/v1.0/station/history",
                {
                    stationId: Number(station.id),
                    startAt,
                    endAt,
                    granularity: 2
                }
            );

            const records =
                result.stationDataItems || [];

            totalRecords += records.length;

            const validRecords = records.map(item => {

                let date = null;

                if (item.year && item.month && item.day) {
                    date =
                        `${item.year}-${String(item.month).padStart(2, "0")}-${String(item.day).padStart(2, "0")}`;
                } else if (
                    typeof item.time === "string" &&
                    item.time.includes("-")
                ) {
                    date = item.time.slice(0, 10);
                }

                return {
                    date,
                    generation: Number(item.generationValue || 0)
                };

            }).filter(item =>
                item.date &&
                item.generation > 0 &&
                item.date >= scanStart &&
                item.date <= today
            ).sort((a, b) =>
                a.date.localeCompare(b.date)
            );

            if (validRecords.length > 0) {

                firstGenerationDate =
                    validRecords[0].date;

                break;
            }

            currentStart = new Date(currentEnd);
            currentStart.setUTCDate(
                currentStart.getUTCDate() + 1
            );
        }

        return {
            stationId: station.id,
            buildingName: displayName,
            deyeStationName: station.name,
            firstGenerationDate,
            recordsChecked: totalRecords,
            status: firstGenerationDate
                ? "FOUND"
                : "NO_GENERATION_IN_2026"
        };

    } catch (error) {

        console.error(
            "DEYE START DATE ERROR:",
            displayName,
            error.response?.data || error.message
        );

        return {
            stationId: station.id,
            buildingName: displayName,
            firstGenerationDate: null,
            status: "API_ERROR"
        };
    }
}


// ============================================
// CHECK ONLY SELECTED 15 BUILDINGS
// ============================================

async function getAllDeyeBuildingStartDates() {

    const stations = await getStations();

    const results = new Array(
        DEYE_TARGET_STATIONS.length
    );

    let cursor = 0;

    // Only 3 buildings scanned concurrently
    async function worker() {

        while (cursor < DEYE_TARGET_STATIONS.length) {

            const index = cursor++;

            const target = DEYE_TARGET_STATIONS[index];

            const station = stations.find(
                s => Number(s.id) === target.id
            );

            if (!station) {

                results[index] = {
                    stationId: target.id,
                    buildingName: target.label,
                    firstGenerationDate: null,
                    status: "STATION_NOT_FOUND"
                };

                continue;
            }

            console.log(
                `Checking ${index + 1}/${DEYE_TARGET_STATIONS.length}: ${target.label}`
            );

            results[index] =
                await getDeyeBuildingStartDate(
                    station,
                    target.label
                );
        }
    }

    await Promise.all([
        worker(),
        worker(),
        worker()
    ]);

    console.table(results);

    return {
        totalBuildings: 15,
        totalStations: DEYE_TARGET_STATIONS.length,
        scanFrom: "2026-01-01",
        scanTo: getISTDate(0),
        buildings: results
    };
}


// ============================================
// TEST TODAY GENERATION FROM DEYE CLOUD
// ONLY TWO STATIONS
// ============================================

async function getTodayGenerationTest(stationId) {

    try {

        const devices = await getDevices(stationId);

        const inverters = devices.filter(d =>
            d.deviceType === "INVERTER" ||
            d.deviceType === "INV" ||
            d.deviceType === 1
        );

        const results = await Promise.all(
            inverters.map(async (inv) => {

                const latest = await getLatest(inv.deviceSn);

                const dailyItem = latest?.dataList?.find(
                    d => d.key === "DailyActiveProduction"
                );

                const collectionTime = Number(
                    latest?.collectionTime || 0
                );

                const collectionDateIST = collectionTime
                    ? new Intl.DateTimeFormat("en-CA", {
                        timeZone: "Asia/Kolkata",
                        year: "numeric",
                        month: "2-digit",
                        day: "2-digit"
                    }).format(new Date(collectionTime * 1000))
                    : null;

                return {
                    deviceSn: String(inv.deviceSn),
                    collectionTime,
                    collectionDateIST,
                    deviceState: latest?.deviceState ?? null,
                    dailyActiveProduction:
                        dailyItem?.value ?? null
                };

            })
        );

        const totalToday = results.reduce(
            (sum, inv) =>
                sum + Number(inv.dailyActiveProduction || 0),
            0
        );

        return {
            stationId: Number(stationId),
            todayDate: getISTDate(0),
            inverters: results,
            totalToday: Number(totalToday.toFixed(2))
        };

    } catch (error) {

        console.error(
            "TODAY GENERATION TEST ERROR:",
            stationId,
            error.response?.data || error.message
        );

        throw error;
    }
}

const Delete=async(req,res)=>{
    try{
     const data=await getDevices()
     console.log(data)
    }catch(error){ 
        console.log(error)
    }
}
// ================= EXPORT =================

module.exports={

getMainBuildingData,
getSubBuildings,
getWeather,
login,
getGraph,
 getLast10DaysData,
 getReportData,
 getCampusReport,
 getCampusPgtSummary,
 getPgtInverterEnergy,
 getAllDeyeBuildingStartDates,
getDeyeBuildingStartDate,
 getPgtReport,
 getNLCILPgtStations,
 getNUPPLPgtReport,
 getNUPPLPgtStations,
 getNLCILPgtSummary,
  getNUPPLPgtSummary,
  getBTPSPgtReport,
getBTPSPgtStations,
getBTPSPgtSummary,
getAllNLCILPgtStations,
getInverterHistoryForDate,
getTodayGenerationTest,
getNTPLPgtStations,
getNTPLPgtReport
};