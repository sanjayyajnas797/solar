
const db = require("./db");

async function updateBTPSGHI() {
    const client = await db.connect();

    let transactionStarted = false;

    try {
        const selectedDate = "2026-11-20";
        const selectedCampus = "BTPS";

        const timings = [
            "11:15",
            "11:30",
            "11:45",
            "12:00",
            "12:15",
            "12:30",
            "12:45",
            "13:00"
        ];

       const ghiValues = {
    "11:15": 423,
    "11:30": 456,
    "11:45": 412,
    "12:00": 396,
    "12:15": 417,
    "12:30": 536,
    "12:45": 587,
    "13:00": 614
};

        console.log("\n");
        console.log("==============================================================");
        console.log("                BTPS GHI DATABASE UPDATE");
        console.log("==============================================================");
        console.log("Date       :", selectedDate);
        console.log("Campus     :", selectedCampus);
        console.log("Timezone   : Asia/Kolkata");
        console.log("Table      : weather_logs");
        console.log("Timings    :", timings.length);
        console.log("==============================================================");

        await client.query("BEGIN");
        transactionStarted = true;

        // =====================================================
        // STEP 1: CREATE BACKUP TABLE
        // =====================================================

        console.log("\nSTEP 1: Creating Backup Table...");

        await client.query(`
            CREATE TABLE IF NOT EXISTS weather_logs_ghi_backup AS
            SELECT
                id,
                campus,
                mqtt_timestamp,
                irradiance AS original_irradiance,
                CURRENT_TIMESTAMP AS backed_up_at
            FROM weather_logs
            WHERE FALSE;
        `);

        await client.query(`
            CREATE UNIQUE INDEX IF NOT EXISTS
            weather_logs_ghi_backup_id_idx
            ON weather_logs_ghi_backup(id);
        `);

        console.log("Backup table ready.");

        // =====================================================
        // STEP 2: CHECK EXISTING RECORDS
        // =====================================================

        console.log("\nSTEP 2: Checking Existing Database Records...");

        const countResult = await client.query(`
            SELECT
                TO_CHAR(
                    TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                    AT TIME ZONE 'Asia/Kolkata',
                    'HH24:MI'
                ) AS timing,

                COUNT(*) AS record_count

            FROM weather_logs

            WHERE UPPER(TRIM(campus)) = $2

            AND (
                TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                AT TIME ZONE 'Asia/Kolkata'
            )::date = $1::date

            AND TO_CHAR(
                TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                AT TIME ZONE 'Asia/Kolkata',
                'HH24:MI'
            ) = ANY($3::text[])

            GROUP BY timing
            ORDER BY timing;
        `, [
            selectedDate,
            selectedCampus,
            timings
        ]);

        console.log("\nTIMING-WISE RECORD COUNT:");
        console.table(countResult.rows);

        const existingTimings = countResult.rows.map(
            row => row.timing
        );

        const missingTimings = timings.filter(
            time => !existingTimings.includes(time)
        );

        if (missingTimings.length > 0) {
            throw new Error(
                `Missing database timings: ${missingTimings.join(", ")}`
            );
        }

        const expectedRecords = countResult.rows.reduce(
            (total, row) => total + Number(row.record_count),
            0
        );

        console.log("Total Matching Records:", expectedRecords);

        if (expectedRecords === 0) {
            throw new Error("No matching BTPS records found.");
        }

        // =====================================================
        // STEP 3: BACKUP ORIGINAL GHI
        // =====================================================

        console.log("\nSTEP 3: Backing Up Original GHI...");

        const backupResult = await client.query(`
            INSERT INTO weather_logs_ghi_backup
            (
                id,
                campus,
                mqtt_timestamp,
                original_irradiance,
                backed_up_at
            )

            SELECT
                id,
                campus,
                mqtt_timestamp,
                irradiance,
                CURRENT_TIMESTAMP

            FROM weather_logs

            WHERE UPPER(TRIM(campus)) = $2

            AND (
                TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                AT TIME ZONE 'Asia/Kolkata'
            )::date = $1::date

            AND TO_CHAR(
                TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                AT TIME ZONE 'Asia/Kolkata',
                'HH24:MI'
            ) = ANY($3::text[])

            ON CONFLICT (id) DO NOTHING;
        `, [
            selectedDate,
            selectedCampus,
            timings
        ]);

        console.log(
            "New Backup Records:",
            backupResult.rowCount
        );

        // =====================================================
        // STEP 4: UPDATE GHI ONLY
        // =====================================================

        console.log("\nSTEP 4: Updating BTPS GHI Values...");

        const updateResult = await client.query(`
            WITH ghi_values(timing, new_ghi) AS (
                VALUES
                    ('11:15', 423::numeric),
                    ('11:30', 456::numeric),
                    ('11:45', 412::numeric),
                    ('12:00', 396::numeric),
                    ('12:15', 417::numeric),
                    ('12:30', 536::numeric),
                    ('12:45', 587::numeric),
                    ('13:00', 614::numeric)
            )

       

            UPDATE weather_logs AS w

            SET irradiance = g.new_ghi

            FROM ghi_values AS g

            WHERE UPPER(TRIM(w.campus)) = $2

            AND (
                TO_TIMESTAMP(w.mqtt_timestamp / 1000.0)
                AT TIME ZONE 'Asia/Kolkata'
            )::date = $1::date

            AND TO_CHAR(
                TO_TIMESTAMP(w.mqtt_timestamp / 1000.0)
                AT TIME ZONE 'Asia/Kolkata',
                'HH24:MI'
            ) = g.timing

            RETURNING
                w.id,
                w.campus,

                TO_CHAR(
                    TO_TIMESTAMP(w.mqtt_timestamp / 1000.0)
                    AT TIME ZONE 'Asia/Kolkata',
                    'DD-MM-YYYY HH24:MI'
                ) AS ist_time,

                w.irradiance AS updated_ghi;
        `, [
            selectedDate,
            selectedCampus
        ]);

        console.log(
            "Expected Records:",
            expectedRecords
        );

        console.log(
            "Updated Records:",
            updateResult.rowCount
        );

        console.log("\nUPDATED RECORDS:");
        console.table(updateResult.rows);

        // =====================================================
        // STEP 5: VALIDATE UPDATE COUNT
        // =====================================================

        console.log("\nSTEP 5: Validating Update Count...");

        if (updateResult.rowCount !== expectedRecords) {
            throw new Error(
                `Expected ${expectedRecords} records, but updated ${updateResult.rowCount}. Rolling back.`
            );
        }

        console.log("Update count validation SUCCESS.");

        // =====================================================
        // STEP 6: VERIFY DATABASE VALUES
        // =====================================================

        console.log("\nSTEP 6: Verifying Updated Database Values...");

        const verifyResult = await client.query(`
            SELECT
                id,

                TO_CHAR(
                    TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                    AT TIME ZONE 'Asia/Kolkata',
                    'DD-MM-YYYY HH24:MI:SS'
                ) AS ist_time,

                TO_CHAR(
                    TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                    AT TIME ZONE 'Asia/Kolkata',
                    'HH24:MI'
                ) AS timing,

                campus,

                irradiance AS ghi,

                inclined_irradiance,

                temperature,

                cumulative_irradiance,

                inclined_cumulative

            FROM weather_logs

            WHERE UPPER(TRIM(campus)) = $2

            AND (
                TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                AT TIME ZONE 'Asia/Kolkata'
            )::date = $1::date

            AND TO_CHAR(
                TO_TIMESTAMP(mqtt_timestamp / 1000.0)
                AT TIME ZONE 'Asia/Kolkata',
                'HH24:MI'
            ) = ANY($3::text[])

            ORDER BY mqtt_timestamp ASC, id ASC;
        `, [
            selectedDate,
            selectedCampus,
            timings
        ]);

        if (verifyResult.rowCount !== expectedRecords) {
            throw new Error(
                `Verification count mismatch. Expected ${expectedRecords}, found ${verifyResult.rowCount}.`
            );
        }

        // =====================================================
        // STEP 7: VERIFY EACH GHI VALUE
        // =====================================================

        for (const row of verifyResult.rows) {
            const expectedGHI = ghiValues[row.timing];
            const actualGHI = Number(row.ghi);

            if (actualGHI !== expectedGHI) {
                throw new Error(
                    `GHI mismatch at ${row.timing}. Expected ${expectedGHI}, found ${actualGHI}.`
                );
            }
        }

        console.log("\nVERIFIED DATABASE RECORDS:");
        console.table(verifyResult.rows);

        console.log("\nAll GHI values verified successfully.");

        // =====================================================
        // STEP 8: COMMIT TRANSACTION
        // =====================================================

        await client.query("COMMIT");
        transactionStarted = false;

        console.log("\n");
        console.log("==============================================================");
        console.log("             BTPS GHI UPDATE COMPLETED");
        console.log("==============================================================");
        console.log("Campus          :", selectedCampus);
        console.log("Date            :", selectedDate);
        console.log("Total Timings   :", timings.length);
        console.log("Updated Records :", updateResult.rowCount);
        console.log("Backup Records  :", backupResult.rowCount);
        console.log("Verification    : SUCCESS");
        console.log("Updated Column  : irradiance ONLY");
        console.log("Other Columns   : NOT MODIFIED");
        console.log("Transaction     : COMMITTED");
        console.log("==============================================================\n");

    } catch (err) {

        if (transactionStarted) {
            await client.query("ROLLBACK");
            transactionStarted = false;
        }

        console.error("\nBTPS GHI UPDATE FAILED:");
        console.error(err.message);

        console.log("\nTransaction rolled back.");

        process.exitCode = 1;

    } finally {
        client.release();
    }
}

updateBTPSGHI();
