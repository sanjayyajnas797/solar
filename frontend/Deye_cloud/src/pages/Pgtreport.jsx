import { useState, useEffect } from "react";
import axios from "axios";
import { useNavigate } from "react-router-dom";

import "./pgtreport.css";

import MainLogo from "../assets/main logo.png";
import SunLogo from "../assets/sunlogo.png";

import API_BASE from "./config";
import { getLoggedInUser } from "../services/authservices";
import ExcelJS from "exceljs";

function PgtReport() {

    const user = getLoggedInUser();

const isBuildingUser = user?.role === "building";

const allowedStationIds = (user?.allowedStationIds || [])
    .map(id => String(id));

    const navigate = useNavigate();

    const [fromDate, setFromDate] = useState("");
    const [toDate, setToDate] = useState("");



    const [reportData, setReportData] = useState([]);

  const [totals, setTotals] = useState({
    inverterEnergyInterval: null,
    netExportEnergyInterval: null,
    poaIrradiationInterval: null
});
const [selectedStationSource, setSelectedStationSource] =
    useState("");

     const [pgtCalculation, setPgtCalculation] = useState(null);
    const [loading, setLoading] = useState(false);
    const [progress, setProgress] = useState(0);
    const [noDataMessage, setNoDataMessage] = useState("");

    // =========================================================
// PGT NLCIL BUILDING SELECTION
// =========================================================

const [pgtStations, setPgtStations] = useState([]);
const [selectedStationId, setSelectedStationId] = useState("");
const [selectedBuildingName, setSelectedBuildingName] = useState("");
const [selectedCampus, setSelectedCampus] = useState("NLCIL");
const [isBuildingDropdownOpen, setIsBuildingDropdownOpen] = useState(false);


// =========================================================
// PGT BUILDING CACHE
// LOAD NLCIL + NUPPL ONCE
// =========================================================

const [pgtStationCache, setPgtStationCache] = useState({
    NLCIL: [],
    NUPPL: [],
     BTPS: [],
    NTPL: []
});

const [pgtStationsLoading, setPgtStationsLoading] = useState(true);

useEffect(() => {
    const loadPgtStations = async () => {
        try {
            setPgtStationsLoading(true);

            const token = localStorage.getItem("token");

            if (!token) {
                throw new Error("Login token not found. Please login again.");
            }

            const res = await axios.get(
                `${API_BASE}/pgt/stations`,
                {
                    params: {
                        campus: selectedCampus
                    },
                    headers: {
                        Authorization: `Bearer ${token}`
                    }
                }
            );

            const stations = Array.isArray(res.data)
                ? res.data
                : [];

            // Building login: show only allowed station IDs
           // Backend already filters building user's allowed stations.
// Do not filter a second time in frontend.
const filteredStations = stations;

            console.log("PGT API RESPONSE:", res.data);
            console.log("FILTERED PGT BUILDINGS:", filteredStations);

            setPgtStations(filteredStations);

            setPgtStationCache(prev => ({
                ...prev,
                [selectedCampus]: filteredStations
            }));

            // Automatically select when only one building is available
            if (isBuildingUser && filteredStations.length === 1) {
                const station = filteredStations[0];

                setSelectedStationId(String(station.stationId));
                setSelectedBuildingName(station.buildingName || "");
                setSelectedStationSource(station.source || "DEYE");
            } else if (isBuildingUser) {
                setSelectedStationId("");
                setSelectedBuildingName("");
                setSelectedStationSource("");
            }

        } catch (error) {
            console.error(
                "PGT Buildings Load Error:",
                error.response?.data || error.message
            );

            setPgtStations([]);
            setSelectedStationId("");
            setSelectedBuildingName("");
            setSelectedStationSource("");

        } finally {
            setPgtStationsLoading(false);
        }
    };

    loadPgtStations();

}, [selectedCampus, isBuildingUser]);


    // =========================================================
    // GENERATE REPORT
    // =========================================================

    const generateReport = async () => {

        if (!fromDate || !toDate) {

    alert("Please select From Date and To Date.");

    return;

}




        if (fromDate !== toDate) {

            alert(
                "PGT Report currently supports one day at a time. Please select the same date."
            );

            return;

        }


      try {

    // =========================================================
    // VALIDATE BUILDING
    // =========================================================

    if (!selectedStationId) {
        alert("Please select Building.");
        return;
    }

    // =========================================================
    // START LOADING
    // =========================================================

    setLoading(true);
       setProgress(0);

    // Clear previous report
    setReportData([]);

    setTotals({
        inverterEnergyInterval: null,
        netExportEnergyInterval: null,
        poaIrradiationInterval: null
    });

    setPgtCalculation(null);

    setNoDataMessage("");

   const stationId = selectedStationId;
const stationSource = selectedStationSource;

const token = localStorage.getItem("token");

const authConfig = {
    headers: {
        Authorization: `Bearer ${token}`
    }
};

// =========================================================
// SMOOTH PROGRESS WHILE API IS LOADING
// =========================================================

let progressTimer = setInterval(() => {
    setProgress(prev => {
        if (prev >= 90) {
            return 90;
        }

        // Smooth progress
        if (prev < 30) {
            return prev + 2;
        }

        if (prev < 60) {
            return prev + 1;
        }

        return prev + 0.5;
    });
}, 100);


// =========================================================
// GET PGT REPORT
// =========================================================

let res;

if (selectedCampus === "NLCIL") {
   res = await axios.get(
    `${API_BASE}/pgt/report/${stationId}`,
    {
        ...authConfig,
        params: {
            date: fromDate,
            source: stationSource
        }
    }
);
}
else if (selectedCampus === "NUPPL") {
    res = await axios.get(
    `${API_BASE}/pgt/nuppl/report/${stationId}`,
    {
        ...authConfig,
        params: {
            date: fromDate
        }
    }
);
}
else if (selectedCampus === "BTPS") {
   res = await axios.get(
    `${API_BASE}/pgt/btps/report/${stationId}`,
    {
        ...authConfig,
        params: {
            date: fromDate
        }
    }
);
}
else if (selectedCampus === "NTPL") {
   res = await axios.get(
    `${API_BASE}/pgt/ntpl/report/${stationId}`,
    {
        ...authConfig,
        params: {
            date: fromDate
        }
    }
);
}


// =========================================================
// GET REPORT ROWS FROM API RESPONSE
// =========================================================

const rows = Array.isArray(res?.data?.rows)
    ? res.data.rows
    : Array.isArray(res?.data)
        ? res.data
        : [];

// =========================================================
// CHECK WATCHER + INVERTER DATA
// =========================================================

const hasWatcherRow = rows.some(row =>
    row.isPgtStart === true ||
    row.is_pgt_start === true
);

const hasInverterRows = rows.some(row =>
    row.inverterEnergy !== null &&
    row.inverterEnergy !== undefined
);

// =========================================================
// UPDATE REPORT DATA
// =========================================================

setReportData(rows);

setTotals(
    res?.data?.totals || {}
);

setPgtCalculation(
    res?.data?.pgtCalculation || null
);

// =========================================================
// NO DATA MESSAGE
// =========================================================

if (rows.length === 0) {

    setNoDataMessage(
        "No inverter data or PGT watcher record available for the selected date."
    );

} else if (!hasInverterRows && hasWatcherRow) {

    setNoDataMessage(
        "PGT test started. Inverter data is not available yet."
    );

} else {

    setNoDataMessage("");
}

// =========================================================
// COMPLETE REPORT LOADING
// =========================================================

clearInterval(progressTimer);

setProgress(100);

setTimeout(() => {
    setLoading(false);
}, 500);

        }
        catch (err) {

            console.error(
                "PGT Report Error:",
                err
            );


            alert(
                "Unable to generate PGT report."
            );

        }
      finally {
    // Loading state is handled after progress reaches 100
}

    };


  

    // =========================================================
    // FORMAT DATE
    // =========================================================

    const formatDate = (date) => {

        if (!date) {
            return "-";
        }

        const parts = date.split("-");

        if (parts.length !== 3) {
            return date;
        }

        return `${parts[2]}-${parts[1]}-${parts[0]}`;

    };

 // =========================================================
// PGT PREVIEW CALCULATION
// SAME LOGIC AS EXCEL REPORT
// =========================================================

const previewInstalledCapacity =
    Number(pgtCalculation?.installedDcCapacity) || 0;

const previewInitialEnergy =
    pgtCalculation?.initialInverterEnergy != null
        ? Number(pgtCalculation.initialInverterEnergy)
        : null;

const previewFinalEnergy =
    pgtCalculation?.finalInverterEnergy != null
        ? Number(pgtCalculation.finalInverterEnergy)
        : null;

const previewTotalAC =
    previewInitialEnergy !== null && previewFinalEnergy !== null
        ? previewFinalEnergy - previewInitialEnergy
        : null;

const previewDifferentialEnergy =
    pgtCalculation?.differentialEnergy != null
        ? Number(pgtCalculation.differentialEnergy)
        : 0;

const previewGuaranteedPR =
    pgtCalculation?.guaranteedPr != null
        ? Number(pgtCalculation.guaranteedPr)
        : 75;


    // =========================================================
// PGT START / END INDEX
// =========================================================

const normalizePgtTime = (value) => {

    if (!value) {
        return null;
    }

    const match = String(value)
        .trim()
        .match(/(\d{2}):(\d{2})(?::\d{2})?/);

    if (!match) {
        return null;
    }

    return `${match[1]}:${match[2]}`;
};

// =========================================================
// DISPLAY DATA FILTER - 08:00 AM TO 06:00 PM
// ALL CAMPUSES
// =========================================================

const visibleReportData = reportData.filter(row => {

    const time = normalizePgtTime(row.time);

    return (
        time !== null &&
        time >= "08:00" &&
        time <= "18:00"
    );

});
// ---------------------------------------------------------
// START TIME = FIRST GHI > 750 ROW
// Backend already calculates this
// ---------------------------------------------------------

const pgtStartTime =
    normalizePgtTime(
        pgtCalculation?.testStartDateTime
    );


// ---------------------------------------------------------
// END TIME = 5000 REACHED
// OR LAST AVAILABLE ROW
// Backend already calculates this
// ---------------------------------------------------------

const pgtEndTime =
    normalizePgtTime(
        pgtCalculation?.testEndDateTime
    );


// ---------------------------------------------------------
// FIND START INDEX
// ---------------------------------------------------------


const pgtStartIndex =
    reportData.findIndex(
        row =>
            normalizePgtTime(row.time) ===
            pgtStartTime
    );

const pgtEndIndex =
    reportData.findIndex(
        row =>
            normalizePgtTime(row.time) ===
            pgtEndTime
    );

  
// =========================================================
// PGT ROWS - START TO END
// =========================================================

// =========================================================
// PGT ROWS - START TO END
// EXCLUDE WATCHER ROW FROM 15-MINUTE CALCULATIONS
// =========================================================

const pgtCalculationRows =
    pgtStartIndex >= 0 && pgtEndIndex >= pgtStartIndex
        ? reportData
            .slice(pgtStartIndex, pgtEndIndex + 1)
            .filter(row =>
                row.isPgtStart !== true &&
                row.is_pgt_start !== true
            )
        : [];

// =========================================================
// TOTAL POA GHI
// SAME FORMULA AS EXCEL
// ((CURRENT GHI + NEXT GHI) / 2) * 0.25
// =========================================================

const totalPoaGhi = pgtCalculationRows.reduce(
    (sum, row, index) => {

        const nextRow = pgtCalculationRows[index + 1];

        if (
            !nextRow ||
            row.ghi === null ||
            row.ghi === undefined ||
            nextRow.ghi === null ||
            nextRow.ghi === undefined
        ) {
            return sum;
        }

        return sum + (
            (Number(row.ghi) + Number(nextRow.ghi)) / 2
        ) * 0.25;

    },
    0
);

// =========================================================
// TOTAL POA GII
// SAME FORMULA AS EXCEL
// ((CURRENT GII + NEXT GII) / 2) * 0.25
// =========================================================

const totalPoaGii = pgtCalculationRows.reduce(
    (sum, row, index) => {

        const nextRow = pgtCalculationRows[index + 1];

        if (
            !nextRow ||
            row.gii === null ||
            row.gii === undefined ||
            nextRow.gii === null ||
            nextRow.gii === undefined
        ) {
            return sum;
        }

        return sum + (
            (Number(row.gii) + Number(nextRow.gii)) / 2
        ) * 0.25;

    },
    0
);


// =========================================================
// PGT PREVIEW REFERENCE YIELD
// SAME AS EXCEL K COLUMN SUM BETWEEN START AND END
// EXCLUDE WATCHER ROW
// =========================================================
// =========================================================
// PGT PREVIEW REFERENCE YIELD
// NLCIL & BTPS: STOP CUMULATIVE - START CUMULATIVE
// OTHER CAMPUSES: EXISTING INTERVAL SUM
// =========================================================

let previewPgtGiiTotal = 0;

if (
    (selectedCampus === "NLCIL" || selectedCampus === "BTPS") &&
    pgtStartIndex >= 0 &&
    pgtEndIndex > pgtStartIndex
) {
    const startGiiCumulative =
        Number(reportData[pgtStartIndex]?.inclinedCumulative);

    const stopGiiCumulative =
        Number(reportData[pgtEndIndex]?.inclinedCumulative);

    if (
        Number.isFinite(startGiiCumulative) &&
        Number.isFinite(stopGiiCumulative)
    ) {
        previewPgtGiiTotal =
            stopGiiCumulative - startGiiCumulative;
    }

} else if (
    pgtStartIndex >= 0 &&
    pgtEndIndex >= pgtStartIndex
) {

    previewPgtGiiTotal =
        reportData
            .slice(pgtStartIndex, pgtEndIndex + 1)
            .reduce((sum, row) => {

                if (
                    row.isPgtStart === true ||
                    row.is_pgt_start === true
                ) {
                    return sum;
                }

                const interval =
                    row.giiIrradiationInterval;

                return sum + (
                    interval != null &&
                    Number.isFinite(Number(interval))
                        ? Number(interval)
                        : 0
                );

            }, 0);
}

const previewReferenceYield =
    previewPgtGiiTotal > 0
        ? previewPgtGiiTotal / 1000
        : null;

// =========================================================
// FINAL YIELD
// (TOTAL AC - DIFFERENTIAL) / INSTALLED CAPACITY
// =========================================================

const previewFinalYield =
    previewTotalAC !== null &&
    previewInstalledCapacity > 0
        ? (
            previewTotalAC - previewDifferentialEnergy
        ) / previewInstalledCapacity
        : null;


// =========================================================
// PERFORMANCE RATIO
// (FINAL YIELD / REFERENCE YIELD) * 100
// =========================================================

const previewPerformanceRatio =
    previewFinalYield !== null &&
    previewReferenceYield !== null &&
    previewReferenceYield > 0
        ? (
            previewFinalYield /
            previewReferenceYield
        ) * 100
        : null;


// =========================================================
// PGT RESULT
// =========================================================

const previewPgtResult =
    previewPerformanceRatio !== null
        ? previewPerformanceRatio >= previewGuaranteedPR
            ? "PASS"
            : "FAIL"
        : "PENDING";

   


// =====================================================
// DOWNLOAD PGT EXCEL REPORT
// =====================================================

const downloadExcel = async () => {

    // =====================================================
    // FILTER EXCEL DATA - 08:00 TO 18:00
    // =====================================================

  const excelReportData = reportData.filter(row => {

    const time = normalizePgtTime(row.time);

    return (
        time !== null &&
        (
            (time >= "08:00" && time <= "18:00") ||
            time === pgtStartTime ||
            time === pgtEndTime
        )
    );

});

    if (!excelReportData || excelReportData.length === 0) {
        alert("No PGT records available between 08:00 and 18:00.");
        return;
    }

    try {

        const workbook = new ExcelJS.Workbook();

        workbook.creator =
            "SUN Industrial Automation & Solutions Pvt Ltd";

        workbook.lastModifiedBy =
            "SUN Industrial Automation & Solutions Pvt Ltd";

        workbook.created = new Date();
        workbook.modified = new Date();

        const worksheet =
            workbook.addWorksheet("PGT Data & PR");

        // =========================================================
        // COLORS
        // =========================================================

        const HEADER_BLUE = "165A91";
        const DARK_BLUE = "123B5D";
        const YELLOW = "FFFF00";
        const LIGHT_GREEN = "B7D28A";
        const LIGHT_GREY = "F7F7F7";
        const WHITE = "FFFFFF";
        const BLACK = "000000";
        const BORDER_COLOR = "000000";

        // =========================================================
        // BORDER
        // =========================================================

        const thinBorder = {
            top: {
                style: "thin",
                color: { argb: BORDER_COLOR }
            },
            left: {
                style: "thin",
                color: { argb: BORDER_COLOR }
            },
            bottom: {
                style: "thin",
                color: { argb: BORDER_COLOR }
            },
            right: {
                style: "thin",
                color: { argb: BORDER_COLOR }
            }
        };

        // =========================================================
        // COLUMN WIDTHS
        // =========================================================

 worksheet.columns = [
    { width: 8 },   // A Sl No
    { width: 14 },  // B Date
    { width: 12 },  // C Time
    { width: 13 },  // D GHI
    { width: 14 },  // E GII
    { width: 15 },  // F Module Temp
    { width: 16 },  // G Inverter Energy
    { width: 16 },  // H Inverter Power
    { width: 16 },  // I Calculated kWh
    { width: 21 },  // J POA GHI
    { width: 21 },  // K POA GII
    { width: 14 }   // L Remarks
];

     // =========================================================
// COMPANY HEADER - TOP
// =========================================================

worksheet.getRow(1).height = 42;
worksheet.getRow(2).height = 34;

// Gap between company header and report title
worksheet.getRow(3).height = 22;


// =========================================================
// LOAD LOGOS
// =========================================================

const loadImageBuffer = async (src) => {

    const response = await fetch(src);

    if (!response.ok) {
        throw new Error("Unable to load logo image");
    }

    return await response.arrayBuffer();
};

const nlcLogoBuffer =
    await loadImageBuffer(MainLogo);

const sunLogoBuffer =
    await loadImageBuffer(SunLogo);


// =========================================================
// ADD LOGOS
// =========================================================

const nlcLogoId =
    workbook.addImage({
        buffer: nlcLogoBuffer,
        extension: "png"
    });

const sunLogoId =
    workbook.addImage({
        buffer: sunLogoBuffer,
        extension: "png"
    });


// =====================================================
// PROFESSIONAL PDF-STYLE EXCEL HEADER
// A1:L2 ONLY
// =====================================================

// -----------------------------------------------------
// HEADER ROW HEIGHT
// -----------------------------------------------------

worksheet.getRow(1).height = 42;
worksheet.getRow(2).height = 42;


// =====================================================
// ONLY ONE MERGE
// =====================================================

// IMPORTANT:
// No G/H separate merge.
// No column-based logo/text alignment.

worksheet.mergeCells("A1:J2");


// =====================================================
// CREATE PROFESSIONAL HEADER IMAGE
// =====================================================

const createHeaderImage = async (
    nlcLogoBuffer,
    sunLogoBuffer
) => {

    // -------------------------------------------------
    // Convert ArrayBuffer -> Base64
    // -------------------------------------------------

    const bufferToBase64 = (buffer) => {

        let binary = "";

        const bytes = new Uint8Array(buffer);

        const chunkSize = 0x8000;

        for (
            let i = 0;
            i < bytes.length;
            i += chunkSize
        ) {

            binary += String.fromCharCode(
                ...bytes.subarray(
                    i,
                    Math.min(i + chunkSize, bytes.length)
                )
            );

        }

        return btoa(binary);
    };


    const nlcBase64 =
        bufferToBase64(nlcLogoBuffer);

    const sunBase64 =
        bufferToBase64(sunLogoBuffer);


    // -------------------------------------------------
    // HEADER SIZE
    // -------------------------------------------------

  const width = 1020;
    const height = 108;


    // -------------------------------------------------
    // SVG HEADER
    // -------------------------------------------------

    const svg = `
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="${width}"
            height="${height}"
            viewBox="0 0 ${width} ${height}"
        >

            <!-- ===================================== -->
            <!-- HEADER BACKGROUND -->
            <!-- ===================================== -->

            <rect
                x="0"
                y="0"
                width="${width}"
                height="${height}"
                fill="#063B4D"
            />


            <!-- ===================================== -->
            <!-- NLC LOGO WHITE BOX -->
            <!-- ===================================== -->

            <rect
                x="20"
                y="12"
                width="76"
                height="76"
                rx="12"
                fill="#FFFFFF"
            />


            <!-- ===================================== -->
            <!-- NLC LOGO -->
            <!-- ===================================== -->

            <image
                href="data:image/png;base64,${nlcBase64}"
                x="32"
                y="24"
                width="52"
                height="52"
                preserveAspectRatio="xMidYMid meet"
            />


            <!-- ===================================== -->
            <!-- NLC TEXT -->
            <!-- ===================================== -->

            <text
                x="116"
                y="47"
                font-family="Calibri, Arial, sans-serif"
                font-size="25"
                font-weight="700"
                fill="#FFFFFF"
            >
                NLC India Limited
            </text>

            <text
                x="116"
                y="70"
                font-family="Calibri, Arial, sans-serif"
                font-size="14"
                font-weight="600"
                fill="#D9EAF7"
            >
                Solar Dashboard
            </text>


            <!-- ===================================== -->
            <!-- VERTICAL SEPARATOR -->
            <!-- ===================================== -->

            <line
                x1="390"
                y1="25"
                x2="390"
                y2="83"
                stroke="#5F7D88"
                stroke-width="1"
            />


            <!-- ===================================== -->
            <!-- SUN LOGO WHITE BOX -->
            <!-- ===================================== -->

            <rect
                x="420"
                y="12"
                width="76"
                height="76"
                rx="12"
                fill="#FFFFFF"
            />


            <!-- ===================================== -->
            <!-- SUN LOGO -->
            <!-- ===================================== -->

            <image
                href="data:image/png;base64,${sunBase64}"
                x="432"
                y="24"
                width="52"
                height="52"
                preserveAspectRatio="xMidYMid meet"
            />


            <!-- ===================================== -->
            <!-- SUN EPC TEXT -->
            <!-- ===================================== -->

            <text
                x="515"
                y="43"
                font-family="Calibri, Arial, sans-serif"
                font-size="12"
                font-weight="600"
                fill="#D9EAF7"
            >
                EPC BY
            </text>


            <!-- ===================================== -->
            <!-- SUN COMPANY NAME -->
            <!-- ===================================== -->

            <text
                x="515"
                y="67"
                font-family="Calibri, Arial, sans-serif"
                font-size="18"
                font-weight="700"
                fill="#00E6B8"
            >
                SUN Industrial Automation &amp; Solutions Pvt Ltd
            </text>


            <!-- ===================================== -->
            <!-- BOTTOM LINE -->
            <!-- ===================================== -->

            <line
                x1="0"
                y1="107"
                x2="${width}"
                y2="107"
                stroke="#1B6074"
                stroke-width="1"
            />

        </svg>
    `;


    // -------------------------------------------------
    // SVG -> IMAGE
    // -------------------------------------------------

    const svgBlob = new Blob(
        [svg],
        {
            type: "image/svg+xml;charset=utf-8"
        }
    );

    const svgUrl =
        URL.createObjectURL(svgBlob);


    const img = new Image();

    await new Promise((resolve, reject) => {

        img.onload = resolve;
        img.onerror = reject;

        img.src = svgUrl;

    });


    // -------------------------------------------------
    // DRAW ON CANVAS
    // -------------------------------------------------

    const canvas =
        document.createElement("canvas");

    canvas.width = width;
    canvas.height = height;

    const ctx =
        canvas.getContext("2d");

    ctx.drawImage(
        img,
        0,
        0,
        width,
        height
    );


    URL.revokeObjectURL(svgUrl);


    // -------------------------------------------------
    // CANVAS -> PNG BUFFER
    // -------------------------------------------------

    const pngBlob =
        await new Promise(resolve => {

            canvas.toBlob(
                resolve,
                "image/png"
            );

        });


    return await pngBlob.arrayBuffer();

};


// =====================================================
// CREATE HEADER
// =====================================================

const headerBuffer =
    await createHeaderImage(
        nlcLogoBuffer,
        sunLogoBuffer
    );


// =====================================================
// ADD HEADER IMAGE TO EXCEL
// =====================================================

const headerImageId =
    workbook.addImage({
        buffer: headerBuffer,
        extension: "png"
    });


// =====================================================
// INSERT HEADER IMAGE
// =====================================================

worksheet.addImage(
    headerImageId,
    {
        tl: {
            col: 0,
            row: 0
        },
        ext: {
              width: 1020,
            height: 108
        }
    }
);


// =====================================================
// REMOVE CELL VISUAL CONTENT
// =====================================================

// =====================================================
// HEADER CELL BACKGROUND - A:J ONLY
// =====================================================

for (let row = 1; row <= 2; row++) {

   for (let col = 1; col <= 12; col++) {

        const cell =
            worksheet.getCell(row, col);

        cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: {
                argb: "063B4D"
            }
        };

        cell.border = {};
    }
}

// =====================================================
// ROW 3 - WHITE GAP
// =====================================================

for (let col = 1; col <= 12; col++) {

    worksheet.getCell(3, col).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: {
            argb: "FFFFFF"
        }
    };
}


// =========================================================
// CENTER SEPARATOR
// =========================================================

worksheet.getCell("F1").border = {
    right: {
        style: "thin",
        color: {
            argb: "5F7D88"
        }
    }
};

worksheet.getCell("F2").border = {
    right: {
        style: "thin",
        color: {
            argb: "5F7D88"
        }
    }
};


// =====================================================
// HEADER BOTTOM LINE - A:J ONLY
// =====================================================

for (let col = 1; col <= 12; col++) {

    worksheet.getCell(2, col).border = {
        bottom: {
            style: "thin",
            color: {
                argb: "1B6074"
            }
        }
    };

}


// =========================================================
// WHITE GAP ROW
// =========================================================

for (let col = 1; col <= 12; col++) {

    const cell =
        worksheet.getCell(3, col);

    cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: {
            argb: "FFFFFF"
        }
    };

}
        // =========================================================
        // TITLE ROW
        // =========================================================

      worksheet.mergeCells("A4:G4");

        const titleCell =
           worksheet.getCell("A4");

      titleCell.value =
    `${selectedCampus} - Roof Top Solar – Performance Guarantee Test (PGT) - ${selectedBuildingName || selectedCampus}`;

        titleCell.font = {
            name: "Calibri",
            size: 12,
            bold: true,
            color: {
                argb: BLACK
            }
        };

        titleCell.alignment = {
            horizontal: "center",
            vertical: "middle"
        };

        titleCell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: {
                argb: YELLOW
            }
        };

        titleCell.border = thinBorder;

        // =========================================================
        // DATE LABEL
        // =========================================================

      // =========================================================
// REPORT DATE
// =========================================================

const dateLabel = worksheet.getCell("H4");

dateLabel.value = "Date:";

dateLabel.font = {
    name: "Calibri",
    size: 12,
    bold: true
};

dateLabel.alignment = {
    horizontal: "center",
    vertical: "middle"
};

dateLabel.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: {
        argb: YELLOW
    }
};

dateLabel.border = thinBorder;


// ---------------------------------------------------------
// REPORT DATE VALUE
// ---------------------------------------------------------

worksheet.mergeCells("I4:L4");

const reportDate =
    reportData[0]?.date
        ? formatDate(reportData[0].date)
        : formatDate(fromDate);

const dateCell =
    worksheet.getCell("I4");

dateCell.value = reportDate;

dateCell.font = {
    name: "Calibri",
    size: 12,
    bold: true
};

dateCell.alignment = {
    horizontal: "center",
    vertical: "middle"
};

dateCell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: {
        argb: YELLOW
    }
};

dateCell.border = thinBorder;

       worksheet.getRow(4).height = 24;

        // =========================================================
        // HEADERS
        // =========================================================

     
    const headers = [
    "Sl. No",
    "Date",
    "Time",
    "GHI\n(W/m²)",
    "GII / POA\n(W/m²)",
    "Module\nTemp (°C)",
    "Inverter\nEnergy\n(kWh)",
    "Inverter\nPower\n(kW)",
    "Calculated\nkWh",
    "POA GHI\nfor Interval\n(Wh/m²)",
    "POA GII\nfor Interval\n(Wh/m²)",
    "Remarks"
];

        headers.forEach((header, index) => {

            const cell =
               worksheet.getCell(
    5,
    index + 1
);

            cell.value = header;

            cell.font = {
                name: "Calibri",
                size: 11,
                bold: true,
                color: {
                    argb: WHITE
                }
            };

            cell.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: {
                    argb: HEADER_BLUE
                }
            };

            cell.alignment = {
                horizontal: "center",
                vertical: "middle",
                wrapText: true
            };

            cell.border = thinBorder;

        });
        worksheet.getRow(5).height = 48;

      

        // =========================================================
        // DATA ROWS
        // =========================================================

        const dataStartRow = 6;

        // =========================================================
// PGT START / END ROW INDEX
// =========================================================

const normalizeTimeForPgt = (value) => {

    if (!value) {
        return null;
    }

    const match = String(value)
        .trim()
        .match(/(\d{2}):(\d{2})(?::\d{2})?/);

    if (!match) {
        return null;
    }

    return `${match[1]}:${match[2]}`;
};


// ---------------------------------------------------------
// PGT START TIME
// ---------------------------------------------------------

const pgtStartTime =
    normalizeTimeForPgt(
        pgtCalculation?.testStartDateTime
    );


// ---------------------------------------------------------
// PGT END TIME
// ---------------------------------------------------------

const pgtEndTime =
    normalizeTimeForPgt(
        pgtCalculation?.testEndDateTime
    );


// ---------------------------------------------------------
// FIND START DATA INDEX
// ---------------------------------------------------------

const pgtStartIndex =
    excelReportData.findIndex(
        row =>
            normalizeTimeForPgt(row.time) ===
            pgtStartTime
    );

const pgtEndIndex =
    excelReportData.findIndex(
        row =>
            normalizeTimeForPgt(row.time) ===
            pgtEndTime
    );


// ---------------------------------------------------------
// CONVERT TO EXCEL ROW
// ---------------------------------------------------------

const pgtStartExcelRow =
    pgtStartIndex >= 0
        ? dataStartRow + pgtStartIndex
        : null;

const pgtEndExcelRow =
    pgtEndIndex >= 0
        ? dataStartRow + pgtEndIndex
        : null;

        excelReportData.forEach((row, index) => {

            const excelRow =
                dataStartRow + index;

            const current =
                worksheet.getRow(excelRow);

            // -----------------------------------------------------
            // SL NO
            // -----------------------------------------------------

            current.getCell(1).value =
                index + 1;

            // -----------------------------------------------------
            // DATE
            // IMPORTANT:
            // Keep as STRING to avoid timezone shifting
            // -----------------------------------------------------

            current.getCell(2).value =
                row.date
                    ? formatDate(row.date)
                    : "-";

            // -----------------------------------------------------
            // TIME
            // IMPORTANT:
            // Keep original API time as STRING
            // -----------------------------------------------------

            current.getCell(3).value =
                row.time || "-";

            // -----------------------------------------------------
            // GHI
            // -----------------------------------------------------

            current.getCell(4).value =
                row.ghi !== null &&
                row.ghi !== undefined
                    ? Number(row.ghi)
                    : "-";

            // -----------------------------------------------------
            // GII / POA
            // -----------------------------------------------------

            current.getCell(5).value =
                row.gii !== null &&
                row.gii !== undefined
                    ? Number(row.gii)
                    : "-";

            // -----------------------------------------------------
            // MODULE TEMP
            // -----------------------------------------------------

            current.getCell(6).value =
                row.moduleTemp !== null &&
                row.moduleTemp !== undefined
                    ? Number(row.moduleTemp)
                    : "-";

            // -----------------------------------------------------
            // INVERTER ENERGY
            // -----------------------------------------------------

            current.getCell(7).value =
                row.inverterEnergy !== null &&
                row.inverterEnergy !== undefined
                    ? Number(row.inverterEnergy)
                    : "-";

                    // INVERTER POWER (kW)
current.getCell(8).value =
    row.inverterPowerKw !== null &&
    row.inverterPowerKw !== undefined
        ? Number(row.inverterPowerKw)
        : "-";


 
// -----------------------------------------------------
// CALCULATED kWh
// EXCEL FORMULA
// ((CURRENT INVERTER POWER + NEXT INVERTER POWER) / 2) * 0.25
// -----------------------------------------------------

if (
    index < excelReportData.length - 1 &&
    row.inverterPowerKw !== null &&
    row.inverterPowerKw !== undefined &&
    excelReportData[index + 1].inverterPowerKw !== null &&
    excelReportData[index + 1].inverterPowerKw !== undefined
) {
    current.getCell(9).value = {
        formula:
            `((H${excelRow}+H${excelRow + 1})/2)*0.25`,
        result:
            row.calculatedKwh !== null &&
            row.calculatedKwh !== undefined
                ? Number(row.calculatedKwh)
                : 0
    };
} else {
    current.getCell(9).value = "-";
}

current.getCell(9).numFmt = "0.00";

            // -----------------------------------------------------
            // INVERTER INTERVAL
            //
            // IMPORTANT:
            // Use backend calculated value.
            // DO NOT put Excel formula.
            // -----------------------------------------------------
// -----------------------------------------------------
// POA GHI IRRADIATION INTERVAL
// MANAGER EXCEL FORMULA
// ((CURRENT GHI + NEXT GHI) / 2) * 0.25
// -----------------------------------------------------
if (selectedCampus === "NLCIL" || selectedCampus === "BTPS") {
    current.getCell(10).value =
        row.horizontalCumulative ?? "-";
} else {
    current.getCell(10).value =
        row.ghiIrradiationInterval ?? "-";
}

// -----------------------------------------------------
// POA GII IRRADIATION INTERVAL
// MANAGER EXCEL FORMULA
// ((CURRENT GII + NEXT GII) / 2) * 0.25
// -----------------------------------------------------

if (selectedCampus === "NLCIL" || selectedCampus === "BTPS") {
    current.getCell(11).value =
        row.inclinedCumulative ?? "-";
} else {
    current.getCell(11).value =
        row.giiIrradiationInterval ?? "-";
}
// CUMULATIVE DISPLAY - SAME AS PREVIEW
current.getCell(10).numFmt = "0.00";
current.getCell(11).numFmt = "0.00";
// -----------------------------------------------------
// REMARKS
// -----------------------------------------------------

current.getCell(12).value = "-";

            // -----------------------------------------------------
            // STYLE
            // -----------------------------------------------------

          for (let col = 1; col <= 12; col++) {

                const cell =
                    current.getCell(col);

                cell.font = {
                    name: "Calibri",
                    size: 11,
                    color: {
                        argb: BLACK
                    }
                };

                cell.alignment = {
                    horizontal: "center",
                    vertical: "middle",
                    wrapText: false
                };

                cell.border = thinBorder;

              cell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: {
        argb: WHITE
    }
};

            }
// =====================================================
// PGT START / END ROW HIGHLIGHT
// MATCH BY TIME FROM PGT CALCULATION
// =====================================================

// -----------------------------------------------------
// GET START TIME FROM CALCULATION
// -----------------------------------------------------

const startDateTime =
    pgtCalculation?.testStartDateTime
        ? String(pgtCalculation.testStartDateTime).trim()
        : null;


// -----------------------------------------------------
// GET END TIME FROM CALCULATION
// -----------------------------------------------------

const endDateTime =
    pgtCalculation?.testEndDateTime
        ? String(pgtCalculation.testEndDateTime).trim()
        : null;


// -----------------------------------------------------
// EXTRACT HH:MM:SS
// Works for:
// 2026-08-26 10:15:00
// 26-08-2026 10:15:00
// 2026-08-26T10:15:00
// -----------------------------------------------------

const extractTime = (value) => {

    if (!value) {
        return null;
    }

    const match =
        String(value).match(
            /(\d{2}):(\d{2}):(\d{2})/
        );

    return match
        ? `${match[1]}:${match[2]}:${match[3]}`
        : null;
};


// -----------------------------------------------------
// CALCULATION START / END TIME
// -----------------------------------------------------

const calculationStartTime =
    extractTime(startDateTime);

const calculationEndTime =
    extractTime(endDateTime);


// -----------------------------------------------------
// CURRENT EXCEL ROW TIME
// -----------------------------------------------------

const currentTime =
    row.time
        ? String(row.time).trim()
        : null;


// =====================================================
// START ROW
// =====================================================

const isStartRow =
    calculationStartTime !== null &&
    currentTime === calculationStartTime;


// =====================================================
// END ROW
// =====================================================

const isEndRow =
    calculationEndTime !== null &&
    currentTime === calculationEndTime;


// =====================================================
// HIGHLIGHT START / END ROW ONLY
// =====================================================

// =====================================================
// PGT START / END ROW HIGHLIGHT
// =====================================================
// Highlight the exact PGT Start and PGT End rows
// using the already calculated array indexes.
// =====================================================

const isPgtStartRow =
    pgtStartIndex >= 0 &&
    index === pgtStartIndex;

const isPgtEndRow =
    pgtEndIndex >= 0 &&
    index === pgtEndIndex;


// -----------------------------------------------------
// APPLY HIGHLIGHT
// -----------------------------------------------------

if (isPgtStartRow || isPgtEndRow) {

    for (let col = 1; col <= 12; col++) {

        const cell =
            current.getCell(col);

        cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: {
                argb: "70AD47"
            }
        };

        cell.font = {
            name: "Calibri",
            size: 11,
            bold: true,
            color: {
                argb: BLACK
            }
        };

    }

}


current.height = 22;

        });

        // =========================================================
        // TOTAL ROW
        // =========================================================

     const totalRow =
    dataStartRow + excelReportData.length;

        // Merge A:F for Total label
  worksheet.mergeCells(
    `A${totalRow}:H${totalRow}`
);

        const totalLabel =
            worksheet.getCell(
                totalRow,
                1
            );

        totalLabel.value = "Total";

        totalLabel.font = {
            name: "Calibri",
            size: 12,
            bold: true
        };

        totalLabel.alignment = {
            horizontal: "center",
            vertical: "middle"
        };

        worksheet.getCell(totalRow, 9).value = {
    formula: `SUM(I${dataStartRow}:I${dataStartRow + excelReportData.length - 1})`,
    result: excelReportData.reduce(
        (sum, row) =>
            sum + (
                row.calculatedKwh != null
                    ? Number(row.calculatedKwh)
                    : 0
            ),
        0
    )
};
      
// TOTAL POA GHI - J COLUMN
worksheet.getCell(totalRow, 10).value = {
    formula:
        pgtStartExcelRow !== null &&
        pgtEndExcelRow !== null
            ? `SUM(J${pgtStartExcelRow}:J${pgtEndExcelRow})`
            : "0",
    result: Number(totalPoaGhi)
};

// TOTAL POA GII - K COLUMN
if (
    (selectedCampus === "NLCIL" || selectedCampus === "BTPS") &&
    pgtStartIndex >= 0 &&
    pgtEndIndex > pgtStartIndex
) {
    const startGiiCumulative = Number(
        excelReportData[pgtStartIndex]?.inclinedCumulative
    );

    const stopGiiCumulative = Number(
        excelReportData[pgtEndIndex]?.inclinedCumulative
    );

    const totalGiiCumulative =
        stopGiiCumulative - startGiiCumulative;

    worksheet.getCell(totalRow, 11).value = {
        formula: `K${pgtEndExcelRow}-K${pgtStartExcelRow}`,
        result: totalGiiCumulative
    };
} else {
    worksheet.getCell(totalRow, 11).value = {
        formula:
            pgtStartExcelRow !== null &&
            pgtEndExcelRow !== null
                ? `SUM(K${pgtStartExcelRow}:K${pgtEndExcelRow})`
                : "0",
        result: Number(totalPoaGii)
    };
}

// REMARKS - L COLUMN
worksheet.getCell(totalRow, 12).value = "-";


        // Style total row
      for (let col = 1; col <= 12; col++){

            const cell =
                worksheet.getCell(
                    totalRow,
                    col
                );

            cell.font = {
                name: "Calibri",
                size: 12,
                bold: true
            };

            cell.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: {
                    argb: YELLOW
                }
            };

            cell.border = thinBorder;

            cell.alignment = {
                horizontal: "center",
                vertical: "middle"
            };

        }

        worksheet.getRow(totalRow).height = 25;

        // =========================================================
        // CALCULATION SECTION
        // =========================================================

        const calcHeadingRow =
            totalRow + 2;

        const calcStartRow =
            calcHeadingRow + 1;

            // =====================================================
// CALCULATION EXCEL ROW NUMBERS
// =====================================================

const installedCapacityRow =
    calcStartRow;

const testStartRow =
    calcStartRow + 1;

const testEndRow =
    calcStartRow + 2;

const referenceYieldRow =
    calcStartRow + 3;

const initialEnergyRow =
    calcStartRow + 4;

const finalEnergyRow =
    calcStartRow + 5;

const totalAcRow =
    calcStartRow + 6;

const differentialEnergyRow =
    calcStartRow + 7;

const finalYieldRow =
    calcStartRow + 8;

const performanceRatioRow =
    calcStartRow + 9;

const guaranteedPrRow =
    calcStartRow + 10;

const pgtResultRow =
    calcStartRow + 11;

        // =========================================================
        // CALCULATION HEADING
        // =========================================================

    // =========================================================
// CALCULATION HEADING - FULL WIDTH G:L
// =========================================================

worksheet.mergeCells(
    `G${calcHeadingRow}:J${calcHeadingRow}`
);

const calcHeading =
    worksheet.getCell(
        calcHeadingRow,
        7
    );

calcHeading.value =
    `PG TEST CALCULATION - ${selectedBuildingName || selectedCampus}`;

calcHeading.font = {
    name: "Calibri",
    size: 12,
    bold: true,
    color: {
        argb: "000000"
    }
};

calcHeading.alignment = {
    horizontal: "center",
    vertical: "middle"
};

calcHeading.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: {
        argb: LIGHT_GREEN
    }
};

calcHeading.border = thinBorder;

worksheet.getRow(
    calcHeadingRow
).height = 26;
        worksheet.getRow(
            calcHeadingRow
        ).height = 24;

       const installedCapacity =
    pgtCalculation?.installedDcCapacity ?? null;

const testStartDateTime =
    pgtCalculation?.testStartDateTime ?? null;

const testEndDateTime =
    pgtCalculation?.testEndDateTime ?? null;



const initialInverterEnergy =
    pgtCalculation?.initialInverterEnergy ?? null;

const finalInverterEnergy =
    pgtCalculation?.finalInverterEnergy ?? null;

const totalAC =
    pgtCalculation?.totalAcEnergyGenerated ?? null;

const differentialEnergy =
    pgtCalculation?.differentialEnergy !== null &&
    pgtCalculation?.differentialEnergy !== undefined
        ? Number(pgtCalculation.differentialEnergy)
        : 0;    

const referenceYield =
    pgtCalculation?.referenceYield ?? null;

const finalYield =
    pgtCalculation?.finalYield !== null &&
    pgtCalculation?.finalYield !== undefined
        ? Number(pgtCalculation.finalYield)
        : null;

const performanceRatio =
    pgtCalculation?.performanceRatio !== null &&
    pgtCalculation?.performanceRatio !== undefined
        ? Number(pgtCalculation.performanceRatio)
        : null;

const guaranteedPR =
    pgtCalculation?.guaranteedPr !== null &&
    pgtCalculation?.guaranteedPr !== undefined
        ? Number(pgtCalculation.guaranteedPr)
        : 75;

const pgtResult =
    performanceRatio !== null
        ? performanceRatio >= guaranteedPR
            ? "PASS"
            : "FAIL"
        : "PENDING";

// =====================================================
// FIND PGT START / END EXCEL ROWS
// =====================================================

// =====================================================
// FIND PGT START / END EXCEL ROWS
// =====================================================

// -----------------------------------------------------
// GET TIME AS HH:MM
// Supports:
// 2026-09-01 10:30:00
// 2026-09-01 10:30
// 2026-09-01T10:30:00
// 10:30:00
// 10:30
// -----------------------------------------------------

const normalizeTime = (value) => {

    if (!value) {
        return null;
    }

    const match = String(value)
        .trim()
        .match(/(\d{2}):(\d{2})(?::\d{2})?/);

    if (!match) {
        return null;
    }

    return `${match[1]}:${match[2]}`;
};

// -----------------------------------------------------
// PGT START TIME
// -----------------------------------------------------

const startTimeForFormula =
    normalizeTime(
        pgtCalculation?.testStartDateTime
    );


// -----------------------------------------------------
// PGT END TIME
// -----------------------------------------------------

const endTimeForFormula =
    normalizeTime(
        pgtCalculation?.testEndDateTime
    );


// -----------------------------------------------------
// FIND START ROW
// -----------------------------------------------------

const startDataIndex =
    reportData.findIndex(
        row =>
            normalizeTime(row.time) ===
            startTimeForFormula
    );


// -----------------------------------------------------
// FIND END ROW
// -----------------------------------------------------

const endDataIndex =
    reportData.findIndex(
        row =>
            normalizeTime(row.time) ===
            endTimeForFormula
    );


// -----------------------------------------------------
// CONVERT ARRAY INDEX → EXCEL ROW
// -----------------------------------------------------

const startExcelRow =
    startDataIndex >= 0
        ? dataStartRow + startDataIndex
        : null;


const endExcelRow =
    endDataIndex >= 0
        ? dataStartRow + endDataIndex
        : null;

      
        const calculationRows = [

    // =====================================================
    // 1. INSTALLED DC CAPACITY
    // =====================================================

    [
        "Installed DC Capacity",
        "KWp",
        installedCapacity
    ],


    // =====================================================
    // 2. TEST START DATE & TIME
    // =====================================================

    [
        "Test Start Date & Time",
        "",
        testStartDateTime
            ? testStartDateTime.split(" ")[0]
            : "-",
        testStartDateTime
            ? testStartDateTime.split(" ")[1]
            : "-"
    ],


    // =====================================================
    // 3. TEST END DATE & TIME
    // =====================================================

    [
        "Test End Date & Time",
        "",
        testEndDateTime
            ? testEndDateTime.split(" ")[0]
            : "-",
        testEndDateTime
            ? testEndDateTime.split(" ")[1]
            : "-"
    ],


    // =====================================================
    // 4. REFERENCE YIELD
    // CUMULATIVE GII / 1000
    // =====================================================

    [
        "Reference Yield (Cumulative GII)",
        "kWh/m²",
        null
    ],


    // =====================================================
    // 5. INITIAL INVERTER ENERGY
    // =====================================================

    [
        "Initial Inverter Energy",
        "kWh",
        null
    ],


    // =====================================================
    // 6. FINAL INVERTER ENERGY
    // =====================================================

    [
        "Final Inverter Energy",
        "kWh",
        null
    ],


    // =====================================================
    // 7. TOTAL AC ENERGY GENERATED
    // FINAL - INITIAL
    // =====================================================

    [
        "Total AC Energy Generated",
        "kWh",
        null
    ],


    // =====================================================
    // 8. DIFFERENTIAL ENERGY
    // =====================================================

   [
    "Differencial Energy reading between Net. Meter and Inverter.",
    "kWh",
    differentialEnergy
],


    // =====================================================
    // 9. FINAL YIELD
    // =====================================================

    [
        "Final Yield (After Adjusting the difference between the Inverter kWh & Net. Meter kWh reading) / Kw",
        "kWh/kWp",
        null
    ],


    // =====================================================
    // 10. PERFORMANCE RATIO
    // =====================================================

    [
        "Performance Ratio (PR)\nFinal Yield/Reference Yield",
        "%",
        0
    ],


    // =====================================================
    // 11. GUARANTEED PR
    // =====================================================

    [
        "Guaranteed PR",
        "%",
        guaranteedPR
    ],


    // =====================================================
    // 12. PGT RESULT
    // =====================================================

    [
        "PGT Result",
        "",
        "-"
    ]

];
        // =========================================================
        // WRITE CALCULATION TABLE
        // =========================================================

        calculationRows.forEach(
            (item, index) => {

                const rowNo =
                    calcStartRow + index;

               // =====================================================
// CALCULATION TABLE - FULL WIDTH G:L
// =====================================================

// -----------------------------------------------------
// LABEL = G:I
// -----------------------------------------------------

// LABEL = G:H
worksheet.mergeCells(
    `G${rowNo}:H${rowNo}`
);

const labelCell =
    worksheet.getCell(rowNo, 7);

// UNIT = I
const unitCell =
    worksheet.getCell(rowNo, 9);

// VALUE = J
const valueCell =
    worksheet.getCell(rowNo, 10);
               labelCell.value =
    item[0];

if (index === 1 || index === 2) {

    // DATE
    unitCell.value =
        item[2];

    // TIME
    valueCell.value =
        item[3];

} else {

    unitCell.value =
        item[1];

    valueCell.value =
        item[2];

}

                // -------------------------------------------------
                // STYLE
                // -------------------------------------------------

                labelCell.font = {
                    name: "Calibri",
                    size: 10,
                    bold:
                        index === 0 ||
                        index === 9 ||
                        index === 11
                };

                unitCell.font = {
                    name: "Calibri",
                    size: 10,
                    bold:
                        index === 0 ||
                        index === 9 ||
                        index === 11
                };

                valueCell.font = {
                    name: "Calibri",
                    size: 10,
                    bold:
                        index === 0 ||
                        index === 9 ||
                        index === 11
                };

                labelCell.alignment = {
                    horizontal: "left",
                    vertical: "middle"
                };

                unitCell.alignment = {
                    horizontal: "center",
                    vertical: "middle"
                };

                valueCell.alignment = {
                    horizontal: "center",
                    vertical: "middle"
                };

                labelCell.border =
                    thinBorder;

                unitCell.border =
                    thinBorder;

                valueCell.border =
                    thinBorder;

                // -------------------------------------------------
                // PR ROW
                // -------------------------------------------------

                if (index === 9) {

                    labelCell.fill = {
                        type: "pattern",
                        pattern: "solid",
                        fgColor: {
                            argb: LIGHT_GREEN
                        }
                    };

                    unitCell.fill = {
                        type: "pattern",
                        pattern: "solid",
                        fgColor: {
                            argb: LIGHT_GREEN
                        }
                    };

                    valueCell.fill = {
                        type: "pattern",
                        pattern: "solid",
                        fgColor: {
                            argb: LIGHT_GREEN
                        }
                    };

                }

                // -------------------------------------------------
                // PGT RESULT
                // -------------------------------------------------

                if (index === 11) {

                    labelCell.fill = {
                        type: "pattern",
                        pattern: "solid",
                        fgColor: {
                            argb: LIGHT_GREEN
                        }
                    };

                    unitCell.fill = {
                        type: "pattern",
                        pattern: "solid",
                        fgColor: {
                            argb: LIGHT_GREEN
                        }
                    };

                    valueCell.fill = {
                        type: "pattern",
                        pattern: "solid",
                        fgColor: {
                            argb: LIGHT_GREEN
                        }
                    };

                    valueCell.font = {
                        name: "Calibri",
                        size: 11,
                        bold: true
                    };

                }

                worksheet.getRow(
                    rowNo
                ).height = 22;

            }
        );


// =====================================================
// APPLY EXCEL FORMULAS TO PGT CALCULATION
// EXCEL FORMULA AND CACHED RESULT MUST MATCH
// =====================================================

// -----------------------------------------------------
// SAFE NUMBER CONVERSION
// -----------------------------------------------------

const getValidNumber = (value) => {
    if (
        value === null ||
        value === undefined ||
        value === ""
    ) {
        return null;
    }

    const number = Number(value);

    return Number.isFinite(number)
        ? number
        : null;
};

// -----------------------------------------------------
// GET VALUES FROM THE SAME EXCEL DATA ROWS
// -----------------------------------------------------

const startInverterEnergy =
    pgtStartIndex >= 0
        ? getValidNumber(
            excelReportData[pgtStartIndex]?.inverterEnergy
        )
        : null;

const endInverterEnergy =
    pgtEndIndex >= 0
        ? getValidNumber(
            excelReportData[pgtEndIndex]?.inverterEnergy
        )
        : null;

const installedCapacityValue =
    getValidNumber(installedCapacity);

const differentialEnergyValue =
    getValidNumber(differentialEnergy) ?? 0;
// -----------------------------------------------------
// 1. REFERENCE YIELD
// NLCIL & BTPS: STOP CUMULATIVE - START CUMULATIVE
// OTHER CAMPUSES: EXISTING INTERVAL SUM
// -----------------------------------------------------

let referenceYieldValue = null;

if (
    pgtStartExcelRow !== null &&
    pgtEndExcelRow !== null &&
    pgtEndIndex >= pgtStartIndex
) {

    if (
        selectedCampus === "NLCIL" ||
        selectedCampus === "BTPS"
    ) {

        const startGiiCumulative = getValidNumber(
            excelReportData[pgtStartIndex]?.inclinedCumulative
        );

        const stopGiiCumulative = getValidNumber(
            excelReportData[pgtEndIndex]?.inclinedCumulative
        );

        if (
            startGiiCumulative !== null &&
            stopGiiCumulative !== null
        ) {
            referenceYieldValue =
                (stopGiiCumulative - startGiiCumulative) / 1000;

            worksheet.getCell(referenceYieldRow, 10).value = {
                formula:
                    `(K${pgtEndExcelRow}-K${pgtStartExcelRow})/1000`,
                result: referenceYieldValue
            };
        }

    } else {

        referenceYieldValue =
            excelReportData
                .slice(pgtStartIndex, pgtEndIndex + 1)
                .reduce((sum, row) => {

                    const interval = getValidNumber(
                        row.giiIrradiationInterval
                    );

                    return sum + (interval ?? 0);

                }, 0) / 1000;

        worksheet.getCell(referenceYieldRow, 10).value = {
            formula:
                `SUM(K${pgtStartExcelRow}:K${pgtEndExcelRow})/1000`,
            result: referenceYieldValue
        };
    }

    worksheet.getCell(referenceYieldRow, 10).numFmt = "0.00";

} else {

    worksheet.getCell(referenceYieldRow, 10).value = null;

}
// -----------------------------------------------------
// 2. INITIAL INVERTER ENERGY
// -----------------------------------------------------

if (
    pgtStartExcelRow !== null &&
    startInverterEnergy !== null
) {

    worksheet.getCell(
        initialEnergyRow,
        10
    ).value = {
        formula: `G${pgtStartExcelRow}`,
        result: startInverterEnergy
    };

} else {

    worksheet.getCell(
        initialEnergyRow,
        10
    ).value = null;

}

worksheet.getCell(
    initialEnergyRow,
    10
).numFmt = "0.00";

// -----------------------------------------------------
// 3. FINAL INVERTER ENERGY
// -----------------------------------------------------

if (
    pgtEndExcelRow !== null &&
    endInverterEnergy !== null
) {

    worksheet.getCell(
        finalEnergyRow,
        10
    ).value = {
        formula: `G${pgtEndExcelRow}`,
        result: endInverterEnergy
    };

} else {

    worksheet.getCell(
        finalEnergyRow,
        10
    ).value = null;

}

worksheet.getCell(
    finalEnergyRow,
    10
).numFmt = "0.00";

// -----------------------------------------------------
// 4. TOTAL AC ENERGY
// FINAL ENERGY - INITIAL ENERGY
// -----------------------------------------------------

let totalAcValue = null;

if (
    startInverterEnergy !== null &&
    endInverterEnergy !== null
) {

    totalAcValue =
        endInverterEnergy - startInverterEnergy;

    worksheet.getCell(
        totalAcRow,
        10
    ).value = {
        formula:
            `J${finalEnergyRow}-J${initialEnergyRow}`,
        result: totalAcValue
    };

} else {

    worksheet.getCell(
        totalAcRow,
        10
    ).value = null;

}

worksheet.getCell(
    totalAcRow,
    10
).numFmt = "0.00";

// -----------------------------------------------------
// 5. DIFFERENTIAL ENERGY
// -----------------------------------------------------

worksheet.getCell(
    differentialEnergyRow,
    10
).value = differentialEnergyValue;

worksheet.getCell(
    differentialEnergyRow,
    10
).numFmt = "0.00";

// -----------------------------------------------------
// 6. FINAL YIELD
// (TOTAL AC - DIFFERENTIAL ENERGY) / INSTALLED CAPACITY
// -----------------------------------------------------

let calculatedFinalYield = null;

if (
    totalAcValue !== null &&
    installedCapacityValue !== null &&
    installedCapacityValue > 0
) {

    calculatedFinalYield =
        (
            totalAcValue -
            differentialEnergyValue
        ) / installedCapacityValue;

    worksheet.getCell(
        finalYieldRow,
        10
    ).value = {
        formula:
            `(J${totalAcRow}-J${differentialEnergyRow})/J${installedCapacityRow}`,
        result: calculatedFinalYield
    };

} else {

    worksheet.getCell(
        finalYieldRow,
        10
    ).value = null;

}

worksheet.getCell(
    finalYieldRow,
    10
).numFmt = "0.00";

// -----------------------------------------------------
// 7. PERFORMANCE RATIO
// (FINAL YIELD / REFERENCE YIELD) * 100
// -----------------------------------------------------

let calculatedPerformanceRatio = null;

if (
    calculatedFinalYield !== null &&
    referenceYieldValue !== null &&
    referenceYieldValue > 0
) {

    calculatedPerformanceRatio =
        (
            calculatedFinalYield /
            referenceYieldValue
        ) * 100;

    worksheet.getCell(
        performanceRatioRow,
        10
    ).value = {
        formula:
            `(J${finalYieldRow}/J${referenceYieldRow})*100`,
        result: calculatedPerformanceRatio
    };

} else {

    worksheet.getCell(
        performanceRatioRow,
        10
    ).value = null;

}

worksheet.getCell(
    performanceRatioRow,
    10
).numFmt = "0.00";

// -----------------------------------------------------
// 8. GUARANTEED PR
// -----------------------------------------------------

const guaranteedPRValue =
    getValidNumber(guaranteedPR) ?? 75;

worksheet.getCell(
    guaranteedPrRow,
    10
).value = guaranteedPRValue;

worksheet.getCell(
    guaranteedPrRow,
    10
).numFmt = "0.00";

// -----------------------------------------------------
// 9. PGT RESULT
// PR >= GUARANTEED PR = PASS
// PR < GUARANTEED PR = FAIL
// -----------------------------------------------------

let calculatedPgtResult = "PENDING";

if (calculatedPerformanceRatio !== null) {

    calculatedPgtResult =
        calculatedPerformanceRatio >= guaranteedPRValue
            ? "PASS"
            : "FAIL";

}

worksheet.getCell(
    pgtResultRow,
    10
).value = {
    formula:
        `IF(J${performanceRatioRow}>=J${guaranteedPrRow},"PASS","FAIL")`,
    result: calculatedPgtResult
};

        // =========================================================
        // ALIGNMENT FOR DATA TABLE
        // =========================================================

        for (
            let row = 6;
            row < totalRow;
            row++
        ) {

            for (
    let col = 1;
    col <= 12;
    col++
) {

                worksheet
                    .getCell(row, col)
                    .alignment = {
                        horizontal: "center",
                        vertical: "middle",
                        wrapText: false
                    };

            }

        }

        // =========================================================
        // FREEZE HEADER
        // =========================================================

        worksheet.views = [
            {
                state: "frozen",
                ySplit: 5
            }
        ];

        // =========================================================
        // PRINT SETTINGS
        // =========================================================

        const finalCalcRow =
            calcStartRow +
            calculationRows.length -
            1;

        worksheet.pageSetup = {

            orientation: "landscape",

            paperSize:
                worksheet.PAPERSIZE_A4,

            fitToPage: true,

            fitToWidth: 1,

            fitToHeight: 0,

            horizontalDpi: 300,

            verticalDpi: 300,

            margins: {
                left: 0.20,
                right: 0.20,
                top: 0.40,
                bottom: 0.40,
                header: 0.10,
                footer: 0.10
            }

        };

        // =========================================================
        // PRINT AREA
        // =========================================================

 worksheet.printArea =
    `A1:L${finalCalcRow}`;

        // =========================================================
        // FOOTER
        // =========================================================

        worksheet.headerFooter = {

            oddFooter: {

                center:
                    "Generated by SUN Industrial Automation & Solutions Pvt Ltd"

            }

        };

        // =========================================================
        // DOWNLOAD
        // =========================================================

        const buffer =
            await workbook.xlsx.writeBuffer();

        const blob =
            new Blob(
                [buffer],
                {
                    type:
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                }
            );

        const url =
            window.URL.createObjectURL(blob);

        const link =
            document.createElement("a");

        link.href = url;

     const safeBuildingName =
    (selectedBuildingName || "NLCIL")
        .replace(/[^a-zA-Z0-9]+/g, "_");

const safeCampus =
    (selectedCampus || "NLCIL")
        .replace(/[^a-zA-Z0-9]+/g, "_");

link.download =
    `PGT_Report_${safeCampus}_${safeBuildingName}_${fromDate}.xlsx`;

        document.body.appendChild(link);

        link.click();

        document.body.removeChild(link);

        window.URL.revokeObjectURL(url);

    }
    catch (error) {

        console.error(
            "PGT Excel Download Error:",
            error
        );

        console.error(
            "Error message:",
            error?.message
        );

        console.error(
            "Error stack:",
            error?.stack
        );

        alert(
            "Excel Error: " +
            (
                error?.message ||
                "Unknown error"
            )
        );

    }

};


    // =========================================================
    // RENDER
    // =========================================================

    return (

        <div className="wms-page">

       {/* =====================================================
    PGT REPORT LOADING
===================================================== */}

{loading && (
    <div className="pgtLoadingOverlay">

        <div className="pgtLoadingBox">

            <div className="pgtLoadingRing">
                <svg viewBox="0 0 120 120">

                    <circle
                        className="pgtRingBg"
                        cx="60"
                        cy="60"
                        r="50"
                    />

                    <circle
                        className="pgtRingProgress"
                        cx="60"
                        cy="60"
                        r="50"
                        style={{
                            strokeDashoffset:
                                314 -
                                (314 * progress) / 100
                        }}
                    />

                </svg>

                <div className="pgtProgressText">
                    {progress}%
                </div>
            </div>

            <div className="pgtLoadingTitle">
                Generating Report
            </div>

            <div className="pgtLoadingSub">
                Fetching inverter data and calculating PGT...
            </div>

            <div className="pgtLoadingBar">
                <div
                    className="pgtLoadingBarFill"
                    style={{
                        width: `${progress}%`
                    }}
                />
            </div>

            <div className="pgtLoadingPercent">
                {progress}% Complete
            </div>

        </div>

    </div>
)}

            {/* =====================================================
                FIXED TOP HEADER
            ===================================================== */}

            <header className="wms-report-navbar">


                {/* LEFT */}

                <div className="wms-report-nav-left">

                    <div className="wms-report-logo-box">

                        <img
                            src={MainLogo}
                            alt="NLC Logo"
                        />

                    </div>


                    <div className="wms-report-title-box">

                        <h2>
                            NLC India Limited
                        </h2>

                        <span>
                            Solar Dashboard
                        </span>

                    </div>

                </div>


                {/* DIVIDER */}

                <div className="wms-report-divider"></div>


                {/* CENTER */}

                <div className="wms-report-nav-center">

                    <div className="wms-report-sun-box">

                        <img
                            src={SunLogo}
                            alt="SUN Logo"
                        />

                    </div>


                    <div className="wms-report-company">

                        <small>
                            EPC BY
                        </small>

                        <h4>
                            SUN Industrial Automation & Solutions Pvt Ltd
                        </h4>

                    </div>

                </div>


                {/* RIGHT */}

                <div className="wms-report-nav-right">

                    <div className="wms-report-live">

                        <span className="wms-report-dot"></span>

                        LIVE SYSTEM

                    </div>


                    <div className="wms-report-time">

                        Updated:{" "}

                        {new Date().toLocaleTimeString()}

                    </div>


                    <button
                        className="wms-report-back-btn"
                        onClick={() => navigate("/dashboard")}
                    >
                        ← ← Back
                    </button>

                </div>

            </header>



            {/* =====================================================
                PAGE CONTENT
            ===================================================== */}

            <div className="pgt-page-content">


                {/* =================================================
                    FILTER
                ================================================= */}

                <div className="pgt-filter-card">

                    <div className="pgt-filter-grid">


                        {/* =================================================
    CAMPUS
================================================= */}

{!isBuildingUser && (
    <div className="pgt-filter-item">
        <label>Campus</label>

        <select
            value={selectedCampus}
            onChange={(e) => {
                setSelectedCampus(e.target.value);
                setSelectedStationId("");
                setSelectedBuildingName("");
                setReportData([]);
                setPgtCalculation(null);
            }}
        >
            <option value="NLCIL">NLCIL</option>
            <option value="NTPL">NTPL</option>
            <option value="NUPPL">NUPPL</option>
            <option value="BTPS">BTPS</option>
        </select>
    </div>
)}
{/* BUILDING */}

<div className="pgt-filter-item">

    <label>
        Building
    </label>

    <select
        value={selectedStationId}
       onChange={(e) => {
    const stationId = e.target.value;

    const station =
        pgtStations.find(
            item =>
                String(item.stationId) ===
                String(stationId)
        );

    setSelectedStationId(stationId);

    setSelectedBuildingName(
        station?.buildingName || ""
    );

    setSelectedStationSource(
        station?.source || "DEYE"
    );

    console.log("SELECTED PGT BUILDING:", station);
}}
    >

        <option value="">
    {pgtStationsLoading
        ? "Loading Buildings..."
        : pgtStations.length === 0
            ? "No Buildings Available"
            : "Select Building"}
</option>

        {pgtStations.map((station) => (

            <option
                key={station.stationId}
                value={station.stationId}
            >
                {station.buildingName}
            </option>

        ))}

    </select>

</div>

                        {/* FROM DATE */}

                        <div className="pgt-filter-item">

                            <label>
                                From Date
                            </label>

                            <input
                                type="date"
                                value={fromDate}
                                onChange={(e) =>
                                    setFromDate(e.target.value)
                                }
                            />

                        </div>


                        {/* TO DATE */}

                        <div className="pgt-filter-item">

                            <label>
                                To Date
                            </label>

                            <input
                                type="date"
                                value={toDate}
                                onChange={(e) =>
                                    setToDate(e.target.value)
                                }
                            />

                        </div>


                  


                        {/* BUTTON */}

                        <div className="pgt-filter-item pgt-btn-box">

                            <button
                                className="pgt-generate-btn"
                                onClick={generateReport}
                                disabled={loading}
                            >

                               {loading
    ? "⏳ Loading data..."
    : "📄 Generate Report"
}
                            </button>

                        </div>

                    </div>

                </div>

{/* =================================================
    NO DATA MESSAGE
================================================= */}

{noDataMessage && !loading && (
    <div className="pgt-no-data-message">
        ⚠️ {noDataMessage}
    </div>
)}

                {/* =================================================
                    REPORT
                ================================================= */}

              {visibleReportData.length > 0 && (

                    <div className="pgt-report-preview">


                        {/* =================================================
                            REPORT TITLE
                        ================================================= */}

                       <div className="pgt-report-title">

  <h2>
   {selectedCampus} - Roof Top Solar - Performance Guarantee Test (PGT) -
{selectedBuildingName || selectedCampus}
</h2>

    <div className="pgt-title-actions">

    <span>
        Date: {formatDate(fromDate)}
    </span>

    <button
        className="pgt-excel-btn"
        onClick={downloadExcel}
    >
        📊 Download Excel
    </button>

</div>

</div>



                        {/* =================================================
                            TABLE
                        ================================================= */}

                        <div className="pgt-table-wrapper">

                            <table className="pgt-report-table">

                               <thead>
    <tr>

        <th>
            Sl. No
        </th>

        <th>
            Date
        </th>

        <th>
            Time
        </th>

        <th>
            GHI
            <br />
            (W/m²)
        </th>

        <th>
            GII / POA
            <br />
            (W/m²)
        </th>

        <th>
            Module
            <br />
            Temp (°C)
        </th>

        <th>
            Inverter
            <br />
            Energy (kWh)
        </th>

        <th>
    Inverter
    <br />
    Power (kW)
</th>

<th>
    Calculated
    <br />
    kWh
</th>

        <th>
            POA GHI
            <br />
            for Interval (Wh/m²)
        </th>

        <th>
            POA GII
            <br />
            for Interval (Wh/m²)
        </th>

        <th>
            Remarks
        </th>

    </tr>
</thead>

                                <tbody>

                                  {visibleReportData.map(
    (row, index) => (

                                           <tr
    key={index}
  className={
    row.isPgtStart === true ||
    normalizePgtTime(row.time) === pgtStartTime ||
    normalizePgtTime(row.time) === pgtEndTime
        ? "pgt-start-end-row"
        : ""
}
>


                                                {/* SL NO */}

                                                <td>
                                                    {index + 1}
                                                </td>


                                                {/* DATE */}

                                                <td>
                                                    {formatDate(row.date)}
                                                </td>


                                                {/* TIME */}

                                                <td>
                                                    {row.time || "-"}
                                                </td>


                                                {/* GHI */}

                                                <td>
                                                    {row.ghi !== null &&
                                                     row.ghi !== undefined
                                                        ? row.ghi
                                                        : "-"
                                                    }
                                                </td>


                                                {/* GII */}

                                                <td>
                                                    {row.gii !== null &&
                                                     row.gii !== undefined
                                                        ? row.gii
                                                        : "-"
                                                    }
                                                </td>

{/* MODULE TEMP */}

<td>
    {row.moduleTemp !== null &&
     row.moduleTemp !== undefined
        ? row.moduleTemp
        : "-"
    }
</td>


{/* INVERTER ENERGY */}

<td>
    {row.inverterEnergy !== null &&
     row.inverterEnergy !== undefined
        ? row.inverterEnergy
        : "-"
    }
</td>

{/* INVERTER POWER */}
<td>
    {row.inverterPowerKw !== null &&
     row.inverterPowerKw !== undefined
        ? row.inverterPowerKw
        : "-"
    }
</td>

{/* CALCULATED KWH */}
<td>
    {row.calculatedKwh !== null &&
     row.calculatedKwh !== undefined
        ? Number(row.calculatedKwh).toFixed(2)
        : "-"
    }
</td>


{/* HORIZONTAL CUMULATIVE */}
<td className="pgt-blue-cell">
    {selectedCampus === "NLCIL" || selectedCampus === "BTPS"
        ? (
            row.horizontalCumulative != null
                ? Number(row.horizontalCumulative).toFixed(2)
                : "-"
        )
        : (
            row.ghiIrradiationInterval != null
                ? Number(row.ghiIrradiationInterval).toFixed(2)
                : "-"
        )
    }
</td>


{/* INCLINED CUMULATIVE */}
<td className="pgt-blue-cell">
    {selectedCampus === "NLCIL" || selectedCampus === "BTPS"
        ? (
            row.inclinedCumulative != null
                ? Number(row.inclinedCumulative).toFixed(2)
                : "-"
        )
        : (
            row.giiIrradiationInterval != null
                ? Number(row.giiIrradiationInterval).toFixed(2)
                : "-"
        )
    }
</td>

{/* REMARKS */}

<td>
    -
</td>
                                            </tr>

                                        )
                                    )}


                                    {/* =================================================
                                        TOTAL
                                    ================================================= */}
<tr className="pgt-total-row">

    <td colSpan="9">
        Total
    </td>

    {/* POA GHI TOTAL */}
    <td>
        {totalPoaGhi.toFixed(2)}
    </td>

   {/* POA GII TOTAL */}
<td>
    {(selectedCampus === "NLCIL" || selectedCampus === "BTPS")
        ? (
            pgtStartIndex >= 0 && pgtEndIndex > pgtStartIndex
                ? (
                    Number(reportData[pgtEndIndex]?.inclinedCumulative) -
                    Number(reportData[pgtStartIndex]?.inclinedCumulative)
                  ).toFixed(2)
                : "-"
          )
        : totalPoaGii.toFixed(2)
    }
</td>
    {/* REMARKS */}
    <td>
        -
    </td>

</tr>
                                </tbody>

                            </table>

                        </div>



                        {/* =================================================
                            PG TEST CALCULATION
                        ================================================= */}

                        <div className="pgt-calculation-section">


                           <div className="pgt-calculation-heading">
   PG TEST CALCULATION - {selectedBuildingName || selectedCampus}
</div>

                            {/* Installed DC Capacity */}

                            <div className="pgt-calc-line">

                                <div>
                                    Installed DC Capacity
                                </div>

                                <div>
                                    kWp
                                </div>

                               <strong>
    {previewInstalledCapacity !== null
        ? previewInstalledCapacity.toFixed(2)
        : "-"
    }
</strong>

                            </div>


                            {/* Start */}

                          <div className="pgt-calc-line">

    <div>
        Test Start Date & Time
    </div>

    <div>
        {pgtCalculation?.testStartDateTime
            ? pgtCalculation.testStartDateTime.split(" ")[0]
            : "-"
        }
    </div>

    <strong>
        {pgtCalculation?.testStartDateTime
            ? pgtCalculation.testStartDateTime.split(" ")[1]
            : "-"
        }
    </strong>

</div>


                            {/* End */}

                           <div className="pgt-calc-line">

    <div>
        Test End Date & Time
    </div>

    <div>
        {pgtCalculation?.testEndDateTime
            ? pgtCalculation.testEndDateTime.split(" ")[0]
            : "-"
        }
    </div>

    <strong>
        {pgtCalculation?.testEndDateTime
            ? pgtCalculation.testEndDateTime.split(" ")[1]
            : "-"
        }
    </strong>

</div>


                           

{/* Initial Inverter Energy */}

<div className="pgt-calc-line">

    <div>
        Initial Inverter Energy
    </div>

    <div>
        kWh
    </div>

    <strong>
       {previewInitialEnergy !== null
    ? previewInitialEnergy.toFixed(2)
    : "-"
}
    </strong>

</div>


{/* Final Inverter Energy */}

<div className="pgt-calc-line">

    <div>
        Final Inverter Energy
    </div>

    <div>
        kWh
    </div>

    <strong>
       {previewFinalEnergy !== null
    ? previewFinalEnergy.toFixed(2)
    : "-"
}
    </strong>

</div>


                           {/* Total AC Energy */}

<div className="pgt-calc-line">

    <div>
        Total AC Energy Generated
    </div>

    <div>
        kWh
    </div>

    <strong>
       {previewTotalAC !== null
    ? previewTotalAC.toFixed(2)
    : "-"
}
    </strong>

</div>

{/* Differential Energy */}

<div className="pgt-calc-line">

    <div>
        Differential Energy reading between Net. Meter and Inverter.
    </div>

    <div>
        kWh
    </div>

  <strong>
    {previewDifferentialEnergy.toFixed(2)}
</strong>

</div>

                            {/* Reference Yield */}

                            <div className="pgt-calc-line">

                                <div>
                                    Reference Yield
                                </div>

                                <div>
                                  kWh/m²
                                </div>

                                <strong>

                                  {previewReferenceYield !== null
    ? previewReferenceYield.toFixed(2)
    : "-"
}

                                </strong>

                            </div>


                           {/* Final Yield */}

<div className="pgt-calc-line">
    <div>
        Final Yield
    </div>

    <div>
        kWh/kWp
    </div>

   <strong>
    {previewFinalYield !== null
        ? previewFinalYield.toFixed(2)
        : "-"
    }
</strong>
</div>


                           {/* PR */}

<div className="pgt-calc-line pgt-pr-row">

    <div>
        Performance Ratio (PR)
    </div>

    <div>
        %
    </div>

  <strong>
    {previewPerformanceRatio !== null
        ? previewPerformanceRatio.toFixed(2)
        : "-"
    }
</strong>

</div>


                            {/* Guaranteed PR */}

                            <div className="pgt-calc-line">

                                <div>
                                    Guaranteed PR
                                </div>

                                <div>
                                    %
                                </div>

                              <strong>
    {previewGuaranteedPR !== null
        ? previewGuaranteedPR.toFixed(2) + "%"
        : "-"
    }
</strong>

                            </div>


                          {/* RESULT */}

<div className="pgt-calc-line pgt-result-row">

    <div>
        PGT Result
    </div>

    <div></div>

   <strong>
    {previewPgtResult}
</strong>

</div>

                        </div>

                    </div>

                )}

            </div>

        </div>

    );

}

export default PgtReport;