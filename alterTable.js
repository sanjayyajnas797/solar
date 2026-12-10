
const db = require("./db");

async function checkBothWatchers() {
    try {
        console.log("========== BOTH MQTT WATCHER CHECK ==========");

        // =========================================
        // 1. TEST/RX - NLCIL & NLCIC
        // Table: weather_logs
        // =========================================

        console.log("\n========== TEST/RX WATCHER RECORDS ==========");

        const testRows = await db.query(`
            SELECT
                campus,
                TO_CHAR(
                    TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                    AT TIME ZONE 'Asia/Kolkata',
                    'YYYY-MM-DD HH24:MI:SS'
                ) AS watcher_time,
                irradiance AS ghi,
                inclined_irradiance AS gii,
                temperature,
                is_pgt_start
            FROM weather_logs
            WHERE is_pgt_start = TRUE
              AND UPPER(TRIM(campus)) IN ('NLCIL', 'NLCIC')
            ORDER BY mqtt_timestamp DESC
            LIMIT 30;
        `);

        console.table(testRows.rows);

        // =========================================
        // 2. LIBRARY/RX
        // Table: gii_weather_logs
        // =========================================

        console.log("\n========== LIBRARY/RX WATCHER RECORDS ==========");

        const libraryRows = await db.query(`
            SELECT
                TO_CHAR(
                    TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                    AT TIME ZONE 'Asia/Kolkata',
                    'YYYY-MM-DD HH24:MI:SS'
                ) AS watcher_time,
                horizontal_irradiance AS ghi,
                inclined_irradiance AS gii,
                temperature,
                is_pgt_start
            FROM gii_weather_logs
            WHERE is_pgt_start = TRUE
            ORDER BY mqtt_timestamp DESC
            LIMIT 30;
        `);

        console.table(libraryRows.rows);

        // =========================================
        // 3. SUMMARY
        // =========================================

        console.log("\n========== WATCHER SUMMARY ==========");

        console.log("TEST/RX records:", testRows.rowCount);
        console.log("LIBRARY/RX records:", libraryRows.rowCount);

        console.log("\nBOTH MQTT WATCHER CHECK COMPLETED!");

    } catch (error) {
        console.error("WATCHER CHECK ERROR:", error.message);

    } finally {
        if (typeof db.end === "function") {
            await db.end();
        }
    }
}

checkBothWatchers();
