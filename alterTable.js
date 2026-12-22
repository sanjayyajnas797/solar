
const db = require("./db");

async function calculateOctoberNLCILTestRxGII() {
    try {
        console.log("========== NLCIL TEST/RX OCTOBER GII ==========");
        console.log("Table: weather_logs");
        console.log("Campus: NLCIL");
        console.log("Period: October 1 to October 30, 2026");
        console.log("Time: 10:00 AM to 02:00 PM");

        const query = `
           WITH base AS (
    SELECT
        (to_timestamp(mqtt_timestamp / 1000.0)
            AT TIME ZONE 'Asia/Kolkata')::date AS reading_date,

        to_timestamp(mqtt_timestamp / 1000.0)
            AT TIME ZONE 'Asia/Kolkata' AS reading_time,

        mqtt_timestamp,
        inclined_irradiance,

        ROW_NUMBER() OVER (
            PARTITION BY mqtt_timestamp
            ORDER BY mqtt_timestamp
        ) AS rn

    FROM gii_weather_logs

    WHERE
        (to_timestamp(mqtt_timestamp / 1000.0)
            AT TIME ZONE 'Asia/Kolkata')
            >= TIMESTAMP '2026-10-01 00:00:00'

        AND

        (to_timestamp(mqtt_timestamp / 1000.0)
            AT TIME ZONE 'Asia/Kolkata')
            < TIMESTAMP '2026-10-31 00:00:00'

        AND

        (to_timestamp(mqtt_timestamp / 1000.0)
            AT TIME ZONE 'Asia/Kolkata')::time
            BETWEEN TIME '10:00:00' AND TIME '14:00:00'
),

daily_average AS (
    SELECT
        reading_date,
        COUNT(*) AS total_readings,
        ROUND(AVG(inclined_irradiance)::numeric, 2)
            AS average_gii_w_m2

    FROM base
    WHERE rn = 1

    GROUP BY reading_date
)

SELECT
    reading_date,
    total_readings,
    average_gii_w_m2,
    ROUND((average_gii_w_m2 / 1000.0)::numeric, 5)
        AS average_gii_kw_m2

FROM daily_average
ORDER BY reading_date;
        `;

        const result = await db.query(query);

        console.log("\n========== DAILY GII AVERAGES ==========");
        console.table(result.rows);

        const days = result.rows.length;

        const totalDailyAverage = result.rows.reduce(
            (sum, row) => sum + Number(row.daily_gii_average),
            0
        );

        const monthlyAverage = totalDailyAverage / 30;

        console.log("\n========== OCTOBER MONTHLY GII RESULT ==========");
        console.log("Days with data         :", days);
        console.log("Expected days          : 30");
        console.log("Sum of daily averages  :", totalDailyAverage.toFixed(2));
        console.log("Divided by             : 30");
        console.log(
            "NLCIL TEST/RX GII Average:",
            monthlyAverage.toFixed(2),
            "W/m²"
        );
        console.log("===============================================");

    } catch (error) {
        console.error("NLCIL TEST/RX GII ERROR:", error);
    } finally {
        if (typeof db.end === "function") {
            await db.end();
        }
    }
}

calculateOctoberNLCILTestRxGII();
