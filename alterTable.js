
const db = require("./db");

async function addPgtWatcherColumns() {
    try {
        console.log("PGT Watcher column migration started...");

        await db.query(`
            ALTER TABLE weather_logs
            ADD COLUMN IF NOT EXISTS
            is_pgt_start BOOLEAN NOT NULL DEFAULT FALSE;
        `);

        console.log("weather_logs column checked successfully.");

        await db.query(`
            ALTER TABLE gii_weather_logs
            ADD COLUMN IF NOT EXISTS
            is_pgt_start BOOLEAN NOT NULL DEFAULT FALSE;
        `);

        console.log("gii_weather_logs column checked successfully.");

        console.log("PGT WATCHER MIGRATION COMPLETED SUCCESSFULLY!");

    } catch (error) {
        console.error("PGT MIGRATION ERROR:", error.message);
        process.exitCode = 1;
    } finally {
        if (typeof db.end === "function") {
            await db.end();
        }
    }
}

addPgtWatcherColumns();
