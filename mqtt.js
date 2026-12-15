const mqtt = require("mqtt");
const db = require("./db");

// =====================================================
// LIVE WEATHER
// =====================================================
const latestWeather = {

  NLCIL: {
    irradiance: 0,
    inclinedIrradiance: 0,
    temperature: 0,
    mqttTimestamp: null,
    lastUpdate: 0
},

    NLCIC: {
        irradiance: 0,
        temperature: 0,
        mqttTimestamp: null,
        lastUpdate: 0
    },

    NTPL: {
        irradiance: 0,
        temperature: 0,
        mqttTimestamp: null,
        lastUpdate: 0
    },

 NUPPL: {
    irradiance: 0,
    inclinedIrradiance: 0,
    temperature: 0,
    mqttTimestamp: null,
    lastUpdate: 0
},

    BTPS: {
    irradiance: 0,
    inclinedIrradiance: 0,
    temperature: 0,
    mqttTimestamp: null,
    lastUpdate: 0
},

    LIBRARY: {
        irradiance: 0,
        temperature: 0,
        mqttTimestamp: null,
        lastUpdate: 0
    }
};

// =====================================================
// GII SENSOR BUFFER
// =====================================================

let giiBuffer = {
    horizontal: null,
    inclined: null,
    temperature: null,
    mqttTimestamp: null
};

// =====================================================
// TEST/RX SENSOR PAIR BUFFER
// =====================================================

const testRxBuffer = {
    horizontal: null,
    temperature: null,
    inclined: null,

    horizontalReady: false,
    inclinedReady: false,

    mqttTimestamp: null
};

let giiStatus = {
    online: false,
    horizontal_irradiance: 0,
    inclined_irradiance: 0,
    temperature: 0,
    lastUpdate: 0
};

// =====================================================
// GII 10-SECOND CALCULATION MEMORY
// =====================================================

let giiCalculation = {

    previousHorizontal: null,
    previousInclined: null,
    previousTimestamp: null,

    horizontalEnergy: 0,
    inclinedEnergy: 0,

    horizontalCumulative: 0,
inclinedCumulative: 0,

calculationDate: null,

    intervalStart: null,

    latestHorizontal: 0,
    latestInclined: 0,
    latestTemperature: 0,
    latestTimestamp: null
};

// =====================================================
// 15 MINUTE
// =====================================================

const FIFTEEN_MINUTES = 15 * 60 * 1000;

let giiDbSaveTimer = null;
let giiHasData = false;

// =====================================================
// WEATHER 10-SECOND CALCULATION MEMORY
// =====================================================

const weatherCalculation = {

    NLCIL: {
        previousIrradiance: null,
        previousInclined: null,
        previousTimestamp: null,

        cumulativeEnergy: 0,
        intervalEnergy: 0,

        inclinedCumulative: 0,
        inclinedIntervalEnergy: 0,

        latestIrradiance: 0,
        latestInclinedIrradiance: 0,
        latestTemperature: 0,
        latestTimestamp: null,

        hasData: false,
        calculationDate: null
    },

    NLCIC: {
        previousIrradiance: null,
        previousInclined: null,
        previousTimestamp: null,

        cumulativeEnergy: 0,
        intervalEnergy: 0,

        inclinedCumulative: 0,
        inclinedIntervalEnergy: 0,

        latestIrradiance: 0,
        latestInclinedIrradiance: 0,
        latestTemperature: 0,
        latestTimestamp: null,

        hasData: false,
        calculationDate: null
    },

    NTPL: {
        previousIrradiance: null,
        previousInclined: null,
        previousTimestamp: null,

        cumulativeEnergy: 0,
        intervalEnergy: 0,

        inclinedCumulative: 0,
        inclinedIntervalEnergy: 0,

        latestIrradiance: 0,
        latestInclinedIrradiance: 0,
        latestTemperature: 0,
        latestTimestamp: null,

        hasData: false,
        calculationDate: null
    },

    NUPPL: {
        previousIrradiance: null,
        previousInclined: null,
        previousTimestamp: null,

        cumulativeEnergy: 0,
        intervalEnergy: 0,

        inclinedCumulative: 0,
        inclinedIntervalEnergy: 0,

        latestIrradiance: 0,
        latestInclinedIrradiance: 0,
        latestTemperature: 0,
        latestTimestamp: null,

        hasData: false,
        calculationDate: null
    },

    BTPS: {
        previousIrradiance: null,
        previousInclined: null,
        previousTimestamp: null,

        cumulativeEnergy: 0,
        intervalEnergy: 0,

        inclinedCumulative: 0,
        inclinedIntervalEnergy: 0,

        latestIrradiance: 0,
        latestInclinedIrradiance: 0,
        latestTemperature: 0,
        latestTimestamp: null,

        hasData: false,
        calculationDate: null
    }
};

   



// =====================================================
// MQTT CONNECTION
// =====================================================

const client = mqtt.connect("mqtt://13.202.201.160", {

    username: "solar_mqtt",
    password: "Test1234",

    keepalive: 60,
    reconnectPeriod: 5000,
    clean: true
});


// =====================================================
// CONNECT
// =====================================================

client.on("connect", async () => {

    console.log("MQTT Connected ✅");

    await loadCumulativeFromDatabase();

    client.subscribe([
    "test/rx",
    "rajashthan/rx",
    "nuppl/rx",
    "ntpl/rx",
    "library/rx"
], {
    qos: 0
});

    console.log("Subscribed All Topics ✅");
});



// =====================================================
// ALL MQTT DATA - 15 MINUTE DATABASE TIMER
// =====================================================

// =====================================================
// CLOCK-ALIGNED 15 MINUTE DATABASE SAVE
// 10:00, 10:15, 10:30, 10:45...
// =====================================================

function start15MinuteDatabaseScheduler() {

    const scheduleNextSave = () => {

        const now = new Date();

        const next = new Date(now);

        // Next 15-minute boundary
        const currentMinutes = now.getMinutes();

        const nextQuarter =
            Math.floor(currentMinutes / 15) * 15 + 15;

        if (nextQuarter >= 60) {

            next.setHours(
                now.getHours() + 1,
                0,
                0,
                0
            );

        } else {

            next.setMinutes(
                nextQuarter,
                0,
                0
            );

        }

        const delay =
            next.getTime() - now.getTime();

     

        giiDbSaveTimer = setTimeout(
            async () => {

               

                try {

                    const saveTime = new Date(next);

await Promise.all([

    saveGII15Minute(saveTime),

    saveWeather15Minute("NLCIL", saveTime),
    saveWeather15Minute("NLCIC", saveTime),
    saveWeather15Minute("NTPL", saveTime),
    saveWeather15Minute("NUPPL", saveTime),
    saveWeather15Minute("BTPS", saveTime)

]);

                }
                catch (err) {

                    console.error(
                        "❌ 15-MIN DATABASE SAVE ERROR:",
                        err.message
                    );

                }

                // Schedule next 15-minute boundary
                scheduleNextSave();

            },
            delay
        );

    };

    scheduleNextSave();
}


// Start scheduler
 start15MinuteDatabaseScheduler();


// =====================================================
// TIMESTAMP
// =====================================================

function getDate(timestamp) {

    if (!timestamp) {
        return new Date();
    }

    const value = Number(timestamp);

    // MQTT timestamp in seconds
    if (!isNaN(value)) {

        // seconds → milliseconds
        if (value < 100000000000) {
            return new Date(value * 1000);
        }

        // already milliseconds
        return new Date(value);
    }

    // String / ISO timestamp
    const d = new Date(timestamp);

    if (isNaN(d.getTime())) {
        return new Date();
    }

    return d;
}



// =====================================================
// IST DATE KEY
// Used to detect new day
// =====================================================

function getISTDateKey(date) {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(date);
}

// =====================================================
// PGT GHI WATCHER
// Save first GHI >= 750 per campus per day
// =====================================================

const pgtWatcherSaved = new Set();

async function checkPgtGhiWatcher(
    campus,
    horizontal,
    temperature,
    inclined,
    mqttTimestamp,
    source = "weather"
) {
    const ghi = Number(horizontal);

    if (!Number.isFinite(ghi) || ghi < 750) return;

    const eventTime = getDate(mqttTimestamp);

    if (isNaN(eventTime.getTime())) return;

    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        hourCycle: "h23"
    }).formatToParts(eventTime);

    const hour = Number(parts.find(p => p.type === "hour").value);

    if (hour < 6 || hour >= 18) return;

    const eventDate = getISTDateKey(eventTime);

    // Ignore old retained MQTT messages
    if (eventDate !== getISTDateKey(new Date())) return;

    const watcherKey = `${source}_${campus}_${eventDate}`;

    if (pgtWatcherSaved.has(watcherKey)) return;

    pgtWatcherSaved.add(watcherKey);

    try {
        if (source === "gii") {
            const existing = await db.query(`
                SELECT 1
                FROM gii_weather_logs
                WHERE is_pgt_start = TRUE
                  AND (
                    TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                    AT TIME ZONE 'Asia/Kolkata'
                  )::date = $1::date
                LIMIT 1
            `, [eventDate]);

            if (existing.rows.length > 0) return;

            await db.query(`
                INSERT INTO gii_weather_logs
                (
                    horizontal_irradiance,
                    inclined_irradiance,
                    temperature,
                    mqtt_timestamp,
                    horizontal_cumulative,
                    inclined_cumulative,
                    is_pgt_start
                )
                VALUES ($1, $2, $3, $4, $5, $6, TRUE)
            `, [
                ghi,
                Number(inclined) || 0,
                Number(temperature) || 0,
                eventTime.getTime(),
                Number(giiCalculation.horizontalCumulative) || 0,
                Number(giiCalculation.inclinedCumulative) || 0
            ]);

        } else {
            const memory = weatherCalculation[campus];

            if (!memory) {
                throw new Error(`Missing weather memory: ${campus}`);
            }

            const existing = await db.query(`
                SELECT 1
                FROM weather_logs
                WHERE UPPER(TRIM(campus)) = $1
                  AND is_pgt_start = TRUE
                  AND (
                    TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                    AT TIME ZONE 'Asia/Kolkata'
                  )::date = $2::date
                LIMIT 1
            `, [campus, eventDate]);

            if (existing.rows.length > 0) return;

            await db.query(`
                INSERT INTO weather_logs
                (
                    campus,
                    irradiance,
                    inclined_irradiance,
                    temperature,
                    mqtt_timestamp,
                    cumulative_irradiance,
                    inclined_cumulative,
                    is_pgt_start
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
            `, [
                campus,
                ghi,
                Number(inclined) || 0,
                Number(temperature) || 0,
                eventTime.getTime(),
                Number(memory.cumulativeEnergy) || 0,
                Number(memory.inclinedCumulative) || 0
            ]);
        }

        console.log("🌞 PGT GHI WATCHER SAVED", {
            campus,
            date: eventDate,
            time: eventTime.toISOString(),
            GHI: ghi,
            GII: Number(inclined) || 0,
            temperature: Number(temperature) || 0
        });

    } catch (err) {
        pgtWatcherSaved.delete(watcherKey);
        console.error("❌ PGT GHI WATCHER ERROR:", err.message);
    }
}


// =====================================================
// RESTORE TODAY CUMULATIVE FROM DATABASE
// =====================================================

async function loadCumulativeFromDatabase() {

  

    const campuses = [
        "NLCIL",
        "NLCIC",
        "NTPL",
        "NUPPL",
        "BTPS"
    ];

        // =====================================================
    // LIBRARY GII - RESTORE CUMULATIVE AFTER RESTART
    // =====================================================

    try {

        const giiResult = await db.query(`
            SELECT
                horizontal_irradiance,
                inclined_irradiance,
                temperature,
                mqtt_timestamp,

                MAX(COALESCE(horizontal_cumulative, 0))
                    OVER () AS max_horizontal_cumulative,

                MAX(COALESCE(inclined_cumulative, 0))
                    OVER () AS max_inclined_cumulative

            FROM gii_weather_logs

            WHERE (
                TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                AT TIME ZONE 'Asia/Kolkata'
            )::date = (
                CURRENT_TIMESTAMP
                AT TIME ZONE 'Asia/Kolkata'
            )::date

            AND COALESCE(is_pgt_start, FALSE) = FALSE

            ORDER BY mqtt_timestamp DESC
            LIMIT 1
        `);

        if (giiResult.rows.length > 0) {

            const row = giiResult.rows[0];

            const restoredTime =
                new Date(Number(row.mqtt_timestamp));

            giiCalculation.horizontalCumulative =
                Number(row.max_horizontal_cumulative) || 0;

            giiCalculation.inclinedCumulative =
                Number(row.max_inclined_cumulative) || 0;

            giiCalculation.previousHorizontal =
                Number(row.horizontal_irradiance) || 0;

            giiCalculation.previousInclined =
                Number(row.inclined_irradiance) || 0;

            giiCalculation.previousTimestamp =
                restoredTime;

            giiCalculation.latestHorizontal =
                Number(row.horizontal_irradiance) || 0;

            giiCalculation.latestInclined =
                Number(row.inclined_irradiance) || 0;

            giiCalculation.latestTemperature =
                Number(row.temperature) || 0;

            giiCalculation.latestTimestamp =
                restoredTime;

            giiCalculation.calculationDate =
                getISTDateKey(restoredTime);

            giiCalculation.intervalStart =
                restoredTime;

            giiCalculation.horizontalEnergy = 0;
            giiCalculation.inclinedEnergy = 0;

            giiHasData = false;

            console.log("✅ LIBRARY GII RESTORED:", {
                horizontalCumulative:
                    giiCalculation.horizontalCumulative,

                inclinedCumulative:
                    giiCalculation.inclinedCumulative,

                previousHorizontal:
                    giiCalculation.previousHorizontal,

                previousInclined:
                    giiCalculation.previousInclined,

                previousTimestamp:
                    restoredTime
            });

        } else {

            console.log(
                "ℹ️ LIBRARY GII: No today's DB record. Starting fresh."
            );

        }

    } catch (err) {

        console.error(
            "❌ LIBRARY GII RESTORE ERROR:",
            err.message
        );

    }

    for (const campus of campuses) {

        try {

            // =====================================================
            // IMPORTANT:
            // 1. MAX cumulative -> restore cumulative safely
            // 2. Latest row -> restore previous sensor values
            // =====================================================

const result = await db.query(`
    SELECT
        cumulative_irradiance,
        inclined_cumulative,
        irradiance,
        inclined_irradiance,
        temperature,
        mqtt_timestamp,

        MAX(COALESCE(cumulative_irradiance, 0))
            OVER () AS max_horizontal_cumulative,

        MAX(COALESCE(inclined_cumulative, 0))
            OVER () AS max_inclined_cumulative

    FROM weather_logs

    WHERE UPPER(TRIM(campus)) = $1

    AND (
        TO_TIMESTAMP(mqtt_timestamp / 1000.0)
        AT TIME ZONE 'Asia/Kolkata'
    )::date = (
        CURRENT_TIMESTAMP
        AT TIME ZONE 'Asia/Kolkata'
    )::date

    -- NLCIL: Ignore PGT start marker while restoring
  -- Ignore PGT start marker for ALL campuses
AND COALESCE(is_pgt_start, FALSE) = FALSE

ORDER BY mqtt_timestamp DESC
LIMIT 1
`, [campus]);



            const memory = weatherCalculation[campus];

            if (!memory) {
                continue;
            }


            // =====================================================
            // NO TODAY DATA
            // =====================================================

            if (result.rows.length === 0) {

                memory.cumulativeEnergy = 0;
                memory.intervalEnergy = 0;

                memory.previousIrradiance = null;
                memory.previousTimestamp = null;

                memory.latestIrradiance = 0;
                memory.latestTemperature = 0;

                memory.calculationDate =
                    getISTDateKey(new Date());


                // =============================================
                // INCLINED CAMPUSES
                // =============================================

                if (
    campus === "NLCIL" ||
    campus === "NUPPL" ||
    campus === "BTPS" ||
    campus === "NTPL"
) {

                    memory.inclinedCumulative = 0;
                    memory.inclinedIntervalEnergy = 0;

                    memory.previousInclined = null;
                    memory.previousInclinedTimestamp = null;

                    memory.latestInclinedIrradiance = 0;
                }


               

                continue;
            }


            // =====================================================
            // TODAY DATA EXISTS
            // =====================================================

            const row = result.rows[0];


            // =====================================================
            // IMPORTANT FIX
            //
            // Do NOT restore latest cumulative value.
            //
            // Restore MAX cumulative value of TODAY.
            //
            // Example:
            //
            // 15:45 -> 2063.66
            // 16:00 -> 6.25
            //
            // Restart should restore:
            // 2063.66
            //
            // NOT:
            // 6.25
            // =====================================================

  memory.cumulativeEnergy =
    Number(row.max_horizontal_cumulative) || 0;


            // =====================================================
            // LATEST SENSOR VALUE
            // =====================================================

            memory.previousIrradiance =
                Number(row.irradiance) || 0;


            memory.previousTimestamp =
                new Date(Number(row.mqtt_timestamp));


            memory.latestIrradiance =
                Number(row.irradiance) || 0;


            memory.latestTemperature =
                Number(row.temperature) || 0;


            memory.calculationDate =
                getISTDateKey(
                    new Date(Number(row.mqtt_timestamp))
                );


            // =====================================================
            // INCLINED DATA
            // =====================================================

           if (
    campus === "NLCIL" ||
    campus === "NUPPL" ||
    campus === "BTPS" ||
    campus === "NTPL"
) {
                // =============================================
                // RESTORE MAX INCLINED CUMULATIVE
                // =============================================

             memory.inclinedCumulative =
    Number(row.max_inclined_cumulative) || 0;

                // =============================================
                // LATEST GII VALUE
                // =============================================

                memory.previousInclined =
                    Number(row.inclined_irradiance) || 0;


                memory.previousInclinedTimestamp =
                    new Date(Number(row.mqtt_timestamp));


                memory.latestInclinedIrradiance =
                    Number(row.inclined_irradiance) || 0;


                memory.inclinedIntervalEnergy = 0;


              

            } else {

                console.log(
                    `♻️ ${campus} TODAY RESTORED | ` +
                    `Normal:${memory.cumulativeEnergy.toFixed(3)} | ` +
                    `Previous I:${memory.previousIrradiance}`
                );
            }

        } catch (err) {

            console.error(
                `❌ ${campus} cumulative restore error:`,
                err.message
            );
        }
    }


   
}

async function saveWeather(
    campus,
    irradiance,
    temperature,
    mqttTimestamp,
    cumulativeEnergy,
    inclinedIrradiance = 0,
    inclinedCumulative = 0
) {

  

    try {

        await db.query(
            `
            INSERT INTO weather_logs
            (
                campus,
                irradiance,
                inclined_irradiance,
                temperature,
                mqtt_timestamp,
                cumulative_irradiance,
                inclined_cumulative
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            `,
            [
                campus,
                irradiance,
                inclinedIrradiance,
                temperature,

                mqttTimestamp instanceof Date
                    ? mqttTimestamp.getTime()
                    : getDate(mqttTimestamp).getTime(),

                cumulativeEnergy,
                inclinedCumulative
            ]
        );

       

    } catch (err) {

        console.log(
            "Weather DB Insert Error ❌",
            err.message
        );
    }
}





function processWeather(
    campus,
    irradiance,
    temperature,
    mqttTimestamp,
    inclinedIrradiance = null
) {

    const memory = weatherCalculation[campus];

    if (!memory) {
        return;
    }

    const now = getDate(mqttTimestamp);

    if (campus === "NTPL") {
    
}

   // ==========================================
// IGNORE OLD / RETAINED MQTT DATA
// ==========================================

const incomingDateKey = getISTDateKey(now);
const todayDateKey = getISTDateKey(new Date());

if (incomingDateKey !== todayDateKey) {
    console.log(
        `🛑 ${campus} OLD MQTT DATA IGNORED | ` +
        `Incoming: ${incomingDateKey} | ` +
        `Today: ${todayDateKey}`
    );

    return;
}

    // =========================================
    // NEW DAY CHECK
    // =========================================

    const currentDate = getISTDateKey(now);

    if (
        memory.calculationDate !== null &&
        memory.calculationDate !== currentDate
    ) {

       

        // Existing irradiance reset
        memory.cumulativeEnergy = 0;
        memory.intervalEnergy = 0;
        memory.previousIrradiance = null;

       // Inclined irradiance reset
if (
     campus === "NLCIL" ||
    campus === "NUPPL" ||
    campus === "BTPS" ||
    campus === "NTPL"
) {

    memory.inclinedCumulative = 0;
    memory.inclinedIntervalEnergy = 0;
    memory.previousInclined = null;

    memory.latestInclinedIrradiance = 0;
}
        memory.previousTimestamp = null;

        memory.latestIrradiance = 0;
        memory.latestTemperature = 0;
        memory.latestTimestamp = null;

        memory.hasData = false;
    }

    memory.calculationDate = currentDate;

    // =========================================
    // FIRST READING
    // =========================================

    if (memory.previousTimestamp === null) {

        memory.previousIrradiance = irradiance;

       if (
         campus === "NLCIL" ||
    campus === "NUPPL" ||
    campus === "BTPS" ||
    campus === "NTPL"
) {

    memory.previousInclined =
        Number(inclinedIrradiance) || 0;

    memory.latestInclinedIrradiance =
        Number(inclinedIrradiance) || 0;
}

        memory.previousTimestamp = now;

        memory.latestIrradiance = irradiance;
        memory.latestTemperature = temperature;
        memory.latestTimestamp = now;

        memory.hasData = true;

       

        return;
    }

    // =========================================
    // TIME DIFFERENCE
    // =========================================

    let seconds =
        (
            now.getTime() -
            memory.previousTimestamp.getTime()
        ) / 1000;

    // MQTT normally 10 sec
    if (
        seconds <= 0 ||
        seconds > 60
    ) {
        seconds = 10;
    }

    // =========================================
    // NORMAL IRRADIANCE CALCULATION
    // =========================================

    const averageIrradiance =
        (
            memory.previousIrradiance +
            irradiance
        ) / 2;

    const energy =
        averageIrradiance *
        seconds /
        3600;

    memory.cumulativeEnergy += energy;
    memory.intervalEnergy += energy;

    // =========================================
    // NUPPL INCLINED IRRADIANCE CALCULATION
    // SAME AS GII FORMULA
    // =========================================
if (
     campus === "NLCIL" ||
    campus === "NUPPL" ||
    campus === "BTPS" ||
    campus === "NTPL"
) {

    const currentInclined =
        Number(inclinedIrradiance) || 0;

    const inclinedAverage =
        (
            memory.previousInclined +
            currentInclined
        ) / 2;

    const inclinedEnergy =
        inclinedAverage *
        seconds /
        3600;

    memory.inclinedCumulative +=
        inclinedEnergy;

    memory.inclinedIntervalEnergy +=
        inclinedEnergy;

    memory.previousInclined =
        currentInclined;

    memory.latestInclinedIrradiance =
        currentInclined;
}
    // =========================================
    // UPDATE PREVIOUS
    // =========================================

    memory.previousIrradiance = irradiance;
    memory.previousTimestamp = now;

    // =========================================
    // LATEST VALUE
    // =========================================

    memory.latestIrradiance = irradiance;
    memory.latestTemperature = temperature;
    memory.latestTimestamp = now;

    memory.hasData = true;
}

// =====================================================
// GII 15 MIN SAVE
// =====================================================

async function saveGII(
    horizontal,
    inclined,
    temperature,
    mqttTimestamp,
       horizontalCumulative,
    inclinedCumulative
) {

    // IMPORTANT
    // Don't store low/noise readings

  

    try {

        await db.query(
            `
           INSERT INTO gii_weather_logs
(
    horizontal_irradiance,
    inclined_irradiance,
    temperature,
    mqtt_timestamp,
    horizontal_cumulative,
    inclined_cumulative
)
VALUES
(
    $1,
    $2,
    $3,
    $4,
    $5,
    $6
)
            `,
        [
    horizontal,
    inclined,
    temperature,
    mqttTimestamp instanceof Date
        ? mqttTimestamp.getTime()
        : getDate(mqttTimestamp).getTime(),
    horizontalCumulative,
    inclinedCumulative
]
        );

      

    }
    catch (err) {

        console.log(
            "GII DB Insert Error ❌",
            err.message
        );
    }
}



// =====================================================
// PROCESS GII
// MQTT 10 SEC DATA
// MEMORY ONLY
// =====================================================

async function processGII(
    horizontal,
    inclined,
    temperature,
    mqttTimestamp
) {

  let now = getDate(mqttTimestamp);

if (campus === "NTPL") {
    now = new Date();
}
    // =========================================
// NEW DAY CHECK
// =========================================

const currentDate =
    getISTDateKey(now);

if (
    giiCalculation.calculationDate !== null &&
    giiCalculation.calculationDate !== currentDate
) {

  

    // Reset daily cumulative
    giiCalculation.horizontalCumulative = 0;
    giiCalculation.inclinedCumulative = 0;

    // Reset 15-min interval
    giiCalculation.horizontalEnergy = 0;
    giiCalculation.inclinedEnergy = 0;

    // Start fresh from today's first reading
    giiCalculation.previousHorizontal = null;
    giiCalculation.previousInclined = null;
    giiCalculation.previousTimestamp = null;

    giiCalculation.intervalStart = null;

    giiCalculation.latestHorizontal = 0;
    giiCalculation.latestInclined = 0;
    giiCalculation.latestTemperature = 0;
    giiCalculation.latestTimestamp = null;

    giiHasData = false;
}

giiCalculation.calculationDate =
    currentDate;

    // =========================================
    // FIRST READING
    // =========================================

    if (
        giiCalculation.previousTimestamp === null
    ) {

        giiCalculation.previousHorizontal =
            horizontal;

        giiCalculation.previousInclined =
            inclined;

        giiCalculation.previousTimestamp =
            now;

        giiCalculation.intervalStart =
            now;

        giiCalculation.latestHorizontal =
            horizontal;

        giiCalculation.latestInclined =
            inclined;

        giiCalculation.latestTemperature =
            temperature;

        giiCalculation.latestTimestamp =
            now;

        giiHasData = true;

      

        return;
    }


    // =========================================
    // TIME DIFFERENCE
    // =========================================

    let seconds =
        (
            now.getTime() -
            giiCalculation.previousTimestamp.getTime()
        ) / 1000;


    // MQTT normally 10 sec

    if (
        seconds <= 0 ||
        seconds > 60
    ) {

        seconds = 10;

    }


    // =========================================
    // HORIZONTAL ENERGY
    // =========================================

    const horizontalAverage =
        (
            giiCalculation.previousHorizontal +
            horizontal
        ) / 2;


    const horizontalEnergy =
        horizontalAverage *
        seconds /
        3600;


    // =========================================
    // INCLINED ENERGY
    // =========================================

    const inclinedAverage =
        (
            giiCalculation.previousInclined +
            inclined
        ) / 2;


    const inclinedEnergy =
        inclinedAverage *
        seconds /
        3600;


    // =========================================
    // MEMORY ACCUMULATION
    // =========================================

    giiCalculation.horizontalEnergy +=
        horizontalEnergy;

    giiCalculation.inclinedEnergy +=
        inclinedEnergy;

        giiCalculation.horizontalCumulative +=
    horizontalEnergy;

giiCalculation.inclinedCumulative +=
    inclinedEnergy;


    // =========================================
    // UPDATE PREVIOUS
    // =========================================

    giiCalculation.previousHorizontal =
        horizontal;

    giiCalculation.previousInclined =
        inclined;

    giiCalculation.previousTimestamp =
        now;


    // =========================================
    // LATEST LIVE VALUE
    // =========================================

    giiCalculation.latestHorizontal =
        horizontal;

    giiCalculation.latestInclined =
        inclined;

    giiCalculation.latestTemperature =
        temperature;

    giiCalculation.latestTimestamp =
        now;

    giiHasData = true;


    
}

    

// =====================================================
// GII 15 MINUTE DATABASE SAVE
// =====================================================

async function saveGII15Minute(saveTime) {

    // No MQTT data
    if (!giiHasData) {

       

        return;
    }


    const horizontal =
        giiCalculation.latestHorizontal;

    const inclined =
        giiCalculation.latestInclined;

    const temperature =
        giiCalculation.latestTemperature;

   const mqttTimestamp =
    saveTime;

    // =========================================
    // DON'T SAVE LOW / NIGHT DATA
    // =========================================

    if (
        horizontal <= 15 ||
        inclined <= 15
    ) {

      

        resetGIIMemory();

        return;
    }


    try {

       await saveGII(
    horizontal,
    inclined,
    temperature,
    mqttTimestamp,
    giiCalculation.horizontalCumulative,
giiCalculation.inclinedCumulative
);


      


    }
    catch (err) {

        console.log(
            "❌ GII 15-MIN SAVE ERROR:",
            err.message
        );

    }


    // =========================================
    // RESET AFTER 15 MIN
    // =========================================

    resetGIIMemory();
}

// =====================================================
// WEATHER 15 MINUTE DATABASE SAVE
// TA BUILDING STYLE
// DAILY CUMULATIVE + 15 MIN SNAPSHOT
// =====================================================

async function saveWeather15Minute(campus, saveTime) {

    const memory = weatherCalculation[campus];

    if (!memory) {
        return;
    }

   

    // No valid MQTT data
    if (!memory.hasData) {
        return;
    }

    // =========================================
    // DATE VALIDATION
    // =========================================

    if (!memory.latestTimestamp) {
        return;
    }

    const saveDate = getISTDateKey(saveTime);

    const mqttDate = getISTDateKey(
        memory.latestTimestamp
    );

    // Never save previous-day data
    if (
        mqttDate !== saveDate ||
        memory.calculationDate !== saveDate
    ) {

        console.log(
            `SKIP OLD DAY DATA: ${campus}`,
            {
                saveDate,
                mqttDate,
                calculationDate: memory.calculationDate
            }
        );

        return;
    }

    // =========================================
    // STALE MQTT VALIDATION
    // =========================================

    const age =
        saveTime.getTime() -
        memory.latestTimestamp.getTime();

       

    if (age < 0 || age > 60000) {

        console.log(
            `SKIP STALE MQTT: ${campus}`,
            age
        );

        return;
    }

    // =========================================
    // LATEST SENSOR VALUES
    // =========================================

    const irradiance =
        memory.latestIrradiance;

    const temperature =
        memory.latestTemperature;

    const hasInclined =
        campus === "NLCIL" ||
        campus === "NUPPL" ||
        campus === "BTPS" ||
        campus === "NTPL";

    const inclinedIrradiance =
        hasInclined
            ? memory.latestInclinedIrradiance
            : 0;

    // =========================================
    // DAILY CUMULATIVE
    // DO NOT RESET HERE
    // =========================================

    const horizontalCumulative =
        memory.cumulativeEnergy;

    const inclinedCumulative =
        hasInclined
            ? memory.inclinedCumulative
            : 0;

    try {

      

        // =====================================
        // SAVE 15 MINUTE SNAPSHOT
        // =====================================

        await saveWeather(
            campus,
            irradiance,
            temperature,
            saveTime,
            horizontalCumulative,
            inclinedIrradiance,
            inclinedCumulative
        );

        console.log(
            `15 MIN WEATHER SAVED: ${campus}`,
            {
                time: saveTime.toISOString(),
                horizontal: irradiance,
                horizontalCumulative:
                    horizontalCumulative.toFixed(3),
                inclinedCumulative:
                    inclinedCumulative.toFixed(3)
            }
        );

        // =====================================
        // RESET ONLY INTERVAL ENERGY
        // =====================================

        memory.intervalEnergy = 0;

        if (hasInclined) {
            memory.inclinedIntervalEnergy = 0;
        }

        // IMPORTANT:
        // cumulativeEnergy NOT RESET
        // inclinedCumulative NOT RESET
        // previousIrradiance NOT RESET
        // previousTimestamp NOT RESET

    } catch (err) {

        console.log(
            `15 MIN SAVE ERROR: ${campus}`,
            err.message
        );

    }
}


function resetGIIMemory() {

    giiCalculation.horizontalEnergy = 0;
    giiCalculation.inclinedEnergy = 0;

    giiCalculation.intervalStart =
        giiCalculation.latestTimestamp;

    giiHasData = false;

    
}

// =====================================================
// MQTT MESSAGE
// =====================================================

client.on("message", async (topic, message) => {

    try {

        const data =
            JSON.parse(message.toString());

        const status =
            data.payload?.[0]?.status;

        if (!status) {
            return;
        }


        const mqttTimestamp =
            status.timestamp ||
            data.time ||
            new Date();


// =====================================================
// TEST/RX - NLCIL + NLCIC
//
// ttyCOM1_1:
// Param_1 -> Horizontal Irradiance
// Param_2 -> Temperature
//
// ttyCOM1_2:
// Param_3 -> Inclined Irradiance
// =====================================================

if (topic === "test/rx") {

    const subDeviceId =
        data.payload?.[0]?.subDeviceId;

        console.log("📥 TEST/RX DATA:", {
    subDeviceId,
    Param_1: status.Param_1,
    Param_2: status.Param_2,
    Param_3: status.Param_3,
    mqttTimestamp
});

    // -----------------------------------------
    // HORIZONTAL SENSOR
    // -----------------------------------------

    if (subDeviceId === "ttyCOM1_1") {

        const horizontal = Number(status.Param_1);
        const temperature = Number(status.Param_2) / 10;

        if (
            !Number.isFinite(horizontal) ||
            !Number.isFinite(temperature)
        ) {
            
            return;
        }

        testRxBuffer.horizontal = horizontal;
        testRxBuffer.temperature = temperature;
        testRxBuffer.horizontalReady = true;
        testRxBuffer.mqttTimestamp = mqttTimestamp;

        const testInclined =
    Number(
        testRxBuffer.inclined ??
        latestWeather.NLCIL?.inclinedIrradiance ??
        0
    );

void checkPgtGhiWatcher(
    "NLCIL",
    horizontal,
    temperature,
    testInclined,
    mqttTimestamp
);

void checkPgtGhiWatcher(
    "NLCIC",
    horizontal,
    temperature,
    testInclined,
    mqttTimestamp
);
    }

    // -----------------------------------------
    // INCLINED SENSOR
    // -----------------------------------------

    if (subDeviceId === "ttyCOM1_2") {

        const inclined = Number(status.Param_3);

        if (!Number.isFinite(inclined)) {
           
            return;
        }

        testRxBuffer.inclined = inclined;
        testRxBuffer.inclinedReady = true;
        testRxBuffer.mqttTimestamp = mqttTimestamp;
    }

    // -----------------------------------------
    // WAIT UNTIL BOTH SENSOR DATA ARE AVAILABLE
    // -----------------------------------------

    if (
        testRxBuffer.horizontalReady &&
        testRxBuffer.inclinedReady
    ) {

        const weather = {
            irradiance: testRxBuffer.horizontal,
            temperature: testRxBuffer.temperature,
            inclinedIrradiance: testRxBuffer.inclined,
            mqttTimestamp: testRxBuffer.mqttTimestamp,
            lastUpdate: Date.now()
        };

        // -------------------------------------
        // LIVE WEATHER UPDATE
        // -------------------------------------

        latestWeather.NLCIL = { ...weather };
        latestWeather.NLCIC = { ...weather };

        // -------------------------------------
        // NLCIL CALCULATION
        // -------------------------------------

       processWeather(
    "NLCIL",
    weather.irradiance,
    weather.temperature,
    Date.now(),
    weather.inclinedIrradiance
);
        
       
        // -------------------------------------
        // NLCIC CALCULATION
        // -------------------------------------

        processWeather(
            "NLCIC",
            weather.irradiance,
            weather.temperature,
            weather.mqttTimestamp,
            weather.inclinedIrradiance
        );

      
        // -------------------------------------
        // RESET PAIR FLAGS
        // -------------------------------------

        testRxBuffer.horizontalReady = false;
        testRxBuffer.inclinedReady = false;
    }
}
if (topic === "nuppl/rx") {

    const oldNuppl = latestWeather.NUPPL || {};

    latestWeather.NUPPL = {

        ...oldNuppl,

        irradiance:
            status.Param_1 !== undefined
                ? Number(status.Param_1)
                : oldNuppl.irradiance || 0,

        temperature:
            status.Param_2 !== undefined
                ? Number(status.Param_2) / 10
                : oldNuppl.temperature || 0,

        inclinedIrradiance:
            status.Param_3 !== undefined
                ? Number(status.Param_3)
                : oldNuppl.inclinedIrradiance || 0,

        mqttTimestamp: mqttTimestamp,
        lastUpdate: Date.now()
    };

    if (status.Param_1 !== undefined) {
    void checkPgtGhiWatcher(
        "NUPPL",
        latestWeather.NUPPL.irradiance,
        latestWeather.NUPPL.temperature,
        latestWeather.NUPPL.inclinedIrradiance,
        mqttTimestamp
    );
}


    // Param_1 + Param_2 + Param_3 values merge ஆன பிறகு
    // ஒரே ஒரு முறை cumulative calculation
    if (status.Param_3 !== undefined) {

        processWeather(
            "NUPPL",
            latestWeather.NUPPL.irradiance,
            latestWeather.NUPPL.temperature,
            latestWeather.NUPPL.mqttTimestamp,
            latestWeather.NUPPL.inclinedIrradiance
        );

      

    }


  
}


// =====================================================
// NTPL MQTT
//
// Param_1 -> Horizontal Irradiance
// Param_2 -> Module Temperature
// Param_3 -> Inclined Irradiance
// =====================================================

if (topic === "ntpl/rx") {

    const oldNtpl =
        latestWeather.NTPL || {};

    // =========================================
    // MERGE ALL NTPL PARAMETERS
    // =========================================

    latestWeather.NTPL = {

        ...oldNtpl,

        // Horizontal Irradiance
        irradiance:
            status.Param_1 !== undefined
                ? Number(status.Param_1)
                : oldNtpl.irradiance || 0,

        // Module Temperature
        temperature:
            status.Param_2 !== undefined
                ? Number(status.Param_2) / 10
                : oldNtpl.temperature || 0,

        // Inclined Irradiance
        inclinedIrradiance:
            status.Param_3 !== undefined
                ? Number(status.Param_3)
                : oldNtpl.inclinedIrradiance || 0,

        mqttTimestamp:
            mqttTimestamp,

        lastUpdate:
            Date.now()
    };
 
     if (status.Param_1 !== undefined) {
    void checkPgtGhiWatcher(
        "NTPL",
        latestWeather.NTPL.irradiance,
        latestWeather.NTPL.temperature,
        latestWeather.NTPL.inclinedIrradiance,
        mqttTimestamp
    );
}

   // =========================================
// NTPL WEATHER CALCULATION
// CALCULATE ONLY WHEN PARAM_3 ARRIVES
// SAME TRIGGER AS NUPPL AND BTPS
// =========================================

if (status.Param_3 !== undefined) {

    processWeather(
        "NTPL",
        latestWeather.NTPL.irradiance,
        latestWeather.NTPL.temperature,
        latestWeather.NTPL.mqttTimestamp,
        latestWeather.NTPL.inclinedIrradiance
    );

}


  

}



     // =================================================
// GII
// =================================================

if (topic === "library/rx") {

    giiStatus.lastUpdate = Date.now();
    giiStatus.online = true;

    const subDeviceId =
        data.payload?.[0]?.subDeviceId;


    // ---------------------------------------------
    // HORIZONTAL SENSOR
    // ---------------------------------------------

  if (subDeviceId === "ttyCOM1_1") {

    const horizontal =
        Number(status.Param_1) || 0;

    const temperature =
        (Number(status.Param_2) || 0) / 10;

    // =========================================
    // GII LIVE UPDATE - IMMEDIATE
    // =========================================

    giiStatus.online = true;
    giiStatus.horizontal_irradiance = horizontal;
    giiStatus.temperature = temperature;
    giiStatus.lastUpdate = Date.now();

    if (status.Param_1 !== undefined) {
    void checkPgtGhiWatcher(
        "LIBRARY",
        horizontal,
        temperature,
        giiStatus.inclined_irradiance,
        mqttTimestamp,
        "gii"
    );
}

    // Existing calculation memory
    giiCalculation.latestHorizontal =
        horizontal;

    giiCalculation.latestTemperature =
        temperature;

    giiCalculation.latestTimestamp =
        mqttTimestamp;

    // 15-min buffer
    giiBuffer.horizontal =
        horizontal;

    giiBuffer.temperature =
        temperature;

    giiBuffer.mqttTimestamp =
        mqttTimestamp;

   
}


    // ---------------------------------------------
    // INCLINED SENSOR
    // ---------------------------------------------

   if (subDeviceId === "ttyCOM1_2") {

    const inclined =
        Number(status.Param_3) || 0;

    // =========================================
    // GII LIVE UPDATE - IMMEDIATE
    // =========================================

    giiStatus.online = true;
    giiStatus.inclined_irradiance = inclined;
    giiStatus.lastUpdate = Date.now();

    // Existing calculation memory
    giiCalculation.latestInclined =
        inclined;

    giiCalculation.latestTimestamp =
        mqttTimestamp;

    // 15-min buffer
    giiBuffer.inclined =
        inclined;

  
}

    // ---------------------------------------------
    // BOTH AVAILABLE
    // 15-MIN CALCULATION ONLY
    // ---------------------------------------------

    if (
        giiBuffer.horizontal !== null &&
        giiBuffer.inclined !== null &&
        giiBuffer.temperature !== null
    ) {

        await processGII(
            giiBuffer.horizontal,
            giiBuffer.inclined,
            giiBuffer.temperature,
            giiBuffer.mqttTimestamp
        );

     


        // Clear pair buffer
        giiBuffer.horizontal = null;
        giiBuffer.inclined = null;
        giiBuffer.temperature = null;
        giiBuffer.mqttTimestamp = null;
    }
}

if (topic === "rajashthan/rx") {

    const oldBtps =
        latestWeather.BTPS || {};

    latestWeather.BTPS = {

        ...oldBtps,

        irradiance:
            status.Param_1 !== undefined
                ? Number(status.Param_1)
                : oldBtps.irradiance || 0,

        temperature:
            status.Param_2 !== undefined
                ? Number(status.Param_2) / 10
                : oldBtps.temperature || 0,

        inclinedIrradiance:
            status.Param_3 !== undefined
                ? Number(status.Param_3)
                : oldBtps.inclinedIrradiance || 0,

        mqttTimestamp:
            mqttTimestamp,

        lastUpdate:
            Date.now()
    };

     if (status.Param_1 !== undefined) {
    void checkPgtGhiWatcher(
        "BTPS",
        latestWeather.BTPS.irradiance,
        latestWeather.BTPS.temperature,
        latestWeather.BTPS.inclinedIrradiance,
        mqttTimestamp
    );
}

    // =========================================
    // Param_1 + Param_2 + Param_3
    // MERGED DATA → ONE CALCULATION
    // =========================================

    if (status.Param_3 !== undefined) {

        processWeather(
            "BTPS",
            latestWeather.BTPS.irradiance,
            latestWeather.BTPS.temperature,
            latestWeather.BTPS.mqttTimestamp,
            latestWeather.BTPS.inclinedIrradiance
        );
       

    }

}

// =====================================================
// CLOSE MQTT MESSAGE HANDLER
// =====================================================

    } catch (err) {

        console.error(
            "MQTT MESSAGE ERROR ❌:",
            err.message
        );

    }
});


// =====================================================
// LIVE WEATHER
// =====================================================

// =====================================================
// LIVE WEATHER
// =====================================================
function getMQTTWeather(campus) {

    const data =
        latestWeather[campus];


    if (!data) {

        return {

            irradiance: 0,
            temperature: 0,
            inclinedIrradiance: 0,
            online: false
        };
    }


    const age =
        Date.now() -
        data.lastUpdate;


    if (age > 30000) {

        return {

            irradiance: 0,
            temperature: 0,
            inclinedIrradiance: 0,
            online: false
        };
    }


    return {

        irradiance:
            data.irradiance || 0,

        temperature:
            data.temperature || 0,

        inclinedIrradiance:
            data.inclinedIrradiance || 0,

        online: true
    };
}

// =====================================================
// EXPORT
// =====================================================

module.exports = {

    getMQTTWeather,

   getGIIStatus: () => {

    const age =
        Date.now() - giiStatus.lastUpdate;

    // MQTT data not received for 30 sec
    if (age > 30000) {

        return {
            online: false,
            horizontal_irradiance: 0,
            inclined_irradiance: 0,
            temperature: 0,
            lastUpdate: giiStatus.lastUpdate
        };
    }

    return {
        online: true,

        horizontal_irradiance:
            giiStatus.horizontal_irradiance,

        inclined_irradiance:
            giiStatus.inclined_irradiance,

        temperature:
            giiStatus.temperature,

        lastUpdate:
            giiStatus.lastUpdate
    };
}
};