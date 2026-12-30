import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import "./Mainbuilding.css";
import { useRef } from "react";
import logo from "../assets/sunlogo.png";
import campusIcon from "../assets/building.png";

import mainlogo from "../assets/main logo.png";
import Ntpl from "../assets/Ntpl.jpg";
import Nuppl from "../assets/Nuppl.jpg";

import {
  WiDaySunny,
  WiThermometer
} from "react-icons/wi";
import { FaHistory,FaBolt } from "react-icons/fa";

import API_BASE from "./config";


export default function Mainbuilding(){

  // ENERGY FLOW SPEED BASED ON POWER
const getWaveSpeed = (power) => {

  if(power > 1200) return "2s";   // very high power
  if(power > 800) return "3s";    // high
  if(power > 400) return "4s";    // medium
  if(power > 100) return "5s";    // low
  return "6s";                    // very low

};

const navigate = useNavigate();

const [campusList,setCampusList] = useState(()=>{
  const cache = localStorage.getItem("campusCache");
  return cache ? JSON.parse(cache) : [];
});
const [weatherData,setWeatherData] = useState(()=>{
  const cache = localStorage.getItem("weatherCache");
  return cache ? JSON.parse(cache) : {};
});
const [updateTime,setUpdateTime] = useState("");

const [activeAlerts, setActiveAlerts] = useState([]);

const [alertPosition, setAlertPosition] = useState({
  top: 120,
  left: null
});

const alertDragRef = useRef(null);

const handleAlertMouseDown = (e) => {

  if (e.button !== 0) return;

  // Scrollbar click/drag should not move popup
  if (e.target.closest("::-webkit-scrollbar")) {
    return;
  }

  const popup = e.currentTarget;
  const rect = popup.getBoundingClientRect();

  alertDragRef.current = {
    offsetX: e.clientX - rect.left,
    offsetY: e.clientY - rect.top
  };

  const handleMouseMove = (event) => {

    const popupWidth = rect.width;
    const popupHeight = rect.height;

    let left =
      event.clientX - alertDragRef.current.offsetX;

    let top =
      event.clientY - alertDragRef.current.offsetY;

    // Keep popup inside screen
    left = Math.max(
      5,
      Math.min(
        left,
        window.innerWidth - popupWidth - 5
      )
    );

    top = Math.max(
      5,
      Math.min(
        top,
        window.innerHeight - popupHeight - 5
      )
    );

    setAlertPosition({
      top,
      left
    });
  };

  const handleMouseUp = () => {

    document.removeEventListener(
      "mousemove",
      handleMouseMove
    );

    document.removeEventListener(
      "mouseup",
      handleMouseUp
    );

    alertDragRef.current = null;
  };

  document.addEventListener(
    "mousemove",
    handleMouseMove
  );

  document.addEventListener(
    "mouseup",
    handleMouseUp
  );
};

const [giiData,setGiiData]=useState({
    horizontal_irradiance:0,
    inclined_irradiance:0,
    temperature:0
});

const handleLogout=()=>{
  localStorage.removeItem("token");
  navigate("/");
};
const autoRef = useRef(true);

// ✅ ADD HERE
const pageTimerRef = useRef(null);
const backTimerRef = useRef(null);
const getCampusLogo = (name)=>{
switch(name){
case "NLCIL":
case "NLCIC":
case "BTPS":
return mainlogo;
case "NTPL":
return Ntpl;
case "NUPPL":
return Nuppl;
default:
return campusIcon;
}
};

const fetchWeather = async (campus) => {

  try {

    const res = await fetch(
      `${API_BASE}/weather/${campus}`
    );

    const result = await res.json();

    console.log(campus, result);

    return result || {
      irradiance: 0,
      temperature: 0
    };

  } catch (err) {

    console.log("Weather Fetch Error:", err);

    return {
      irradiance: 0,
      temperature: 0
    };

  }

};
const liveRequestRef = useRef(false);

const fetchLiveWeather = async () => {
    if (liveRequestRef.current) return;

    liveRequestRef.current = true;

    try {
        const token = localStorage.getItem("token");

        if (!token) {
            throw new Error("Login token not found");
        }

        const headers = {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
        };

        const [
            giiRes,
            nlcilRes,
            ntplRes,
            nupplRes,
            btpsRes
        ] = await Promise.all([
            fetch(`${API_BASE}/gii/latest`, { headers }),
            fetch(`${API_BASE}/weather/NLCIL`, { headers }),
            fetch(`${API_BASE}/weather/NTPL`, { headers }),
            fetch(`${API_BASE}/weather/NUPPL`, { headers }),
            fetch(`${API_BASE}/weather/BTPS`, { headers })
        ]);

        const responses = [
            giiRes,
            nlcilRes,
            ntplRes,
            nupplRes,
            btpsRes
        ];

        const failedResponse = responses.find(res => !res.ok);

        if (failedResponse) {
            throw new Error(
                `Weather API failed: ${failedResponse.status} ${failedResponse.url}`
            );
        }

        const [
            gii,
            nlcil,
            ntpl,
            nuppl,
            btps
        ] = await Promise.all(
            responses.map(res => res.json())
        );

        setGiiData(gii || {
            horizontal_irradiance: 0,
            inclined_irradiance: 0,
            temperature: 0
        });

        const liveWeather = {
            NLCIL: nlcil || {},

            // NLCIC FTS - WMS not configured
            NLCIC: {
                online: false
            },

            NTPL: ntpl || {},
            NUPPL: nuppl || {},
            BTPS: btps || {}
        };

        setWeatherData(liveWeather);

        localStorage.setItem(
            "weatherCache",
            JSON.stringify(liveWeather)
        );

        setUpdateTime(
            new Date().toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit"
            })
        );

    } catch (err) {
        console.error("LIVE WEATHER ERROR:", err);

    } finally {
        liveRequestRef.current = false;
    }
};

// =====================================================
// LIVE INVERTER ALERTS
// =====================================================

const fetchAlerts = async () => {

    try {

        // GET LOGIN TOKEN
        const token = localStorage.getItem("token");

        if (!token) {
            console.error("Authentication token missing");
            setActiveAlerts([]);
            return;
        }

        // AUTHORIZATION HEADER
        const headers = {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
        };

        // FETCH ALERTS
        const res = await fetch(
            `${API_BASE}/alerts`,
            {
                method: "GET",
                headers
            }
        );

        if (!res.ok) {

            const errorData = await res.json().catch(() => ({}));

            throw new Error(
                errorData.message ||
                errorData.error ||
                `Alert API failed: ${res.status}`
            );

        }

        const result = await res.json();

        if (result.success) {

            setActiveAlerts(
                Array.isArray(result.alerts)
                    ? result.alerts
                    : []
            );

        } else {

            setActiveAlerts([]);

        }

    } catch (err) {

        console.error(
            "Alert Fetch Error:",
            err
        );

    }

};

const fetchData = async () => {
try {

const token = localStorage.getItem("token");

if (!token) {
    console.error("Authentication token missing");
    navigate("/");
    return;
}

const resSub = await fetch(`${API_BASE}/sub-buildings`, {
    method: "GET",
    headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
    }
});

if (!resSub.ok) {
    throw new Error(`Sub-buildings API failed: ${resSub.status}`);
}

const buildings = await resSub.json();

if (!Array.isArray(buildings)) {
    throw new Error("Sub-buildings API response is not an array");
}

const summary={
NLCIL:{today:0,yesterday:0,total:0,count:0},
NLCIC:{today:0,yesterday:0,total:0,count:0},
NTPL:{today:0,yesterday:0,total:0,count:0},
NUPPL:{today:0,yesterday:0,total:0,count:0},
BTPS:{today:0,yesterday:0,total:0,count:0}
};

/* ========================= */
/* OLD LOOP (UNCHANGED) */
/* ========================= */
buildings.forEach(b=>{
const n=b.name?.toUpperCase()||"";

if(n.includes("BTPS")){
summary.BTPS.today+=Number(b.today||0);
summary.BTPS.yesterday+=Number(b.yesterday||0);
summary.BTPS.total+=Number(b.total||0);
summary.BTPS.count++;
}
else if(n.includes("NLCIC")){
summary.NLCIC.today+=Number(b.today||0);
summary.NLCIC.yesterday+=Number(b.yesterday||0);
summary.NLCIC.total+=Number(b.total||0);
summary.NLCIC.count++;
}
else if(n.includes("NTPL")){
summary.NTPL.today+=Number(b.today||0);
summary.NTPL.yesterday+=Number(b.yesterday||0);
summary.NTPL.total+=Number(b.total||0);
summary.NTPL.count++;
}
else if(n.includes("NUPPL")){
summary.NUPPL.today+=Number(b.today||0);
summary.NUPPL.yesterday+=Number(b.yesterday||0);
summary.NUPPL.total+=Number(b.total||0);
summary.NUPPL.count++;
}
else{
summary.NLCIL.today+=Number(b.today||0);
summary.NLCIL.yesterday+=Number(b.yesterday||0);
summary.NLCIL.total+=Number(b.total||0);
summary.NLCIL.count++;
}
});

/* ========================= */
/* ✅ NEW CORRECT LOGIC (ADD ONLY) */
/* ========================= */

const getSum = (list) => ({
  today: list.reduce((s,b)=>s+Number(b.today||0),0),
  yesterday: list.reduce((s,b)=>s+Number(b.yesterday||0),0),
  total: list.reduce((s,b)=>s+Number(b.total||0),0),
  count: list.length
});

/* ✅ PERFECT FILTERING */
const NLCIL_list = buildings.filter(b => {
  const n = b.name?.toUpperCase() || "";
  return (
    (n.includes("NLCIL") && !n.includes("NLCIC")) ||
    n.includes("TPS-2")
  );
});

const NLCIC_list = buildings.filter(b =>
  b.name?.toUpperCase().includes("NLCIC")
);

const NTPL_list = buildings.filter(b =>
  b.name?.toUpperCase().includes("NTPL")
);

const NUPPL_list = buildings.filter(b => {
  const n = b.name?.toUpperCase() || "";

  return (
    n.includes("NUPPL") ||
    n.includes("TYPE 4")||
    n.includes("TYPE-4")||
    n.includes("TYPE -4")||
    n.includes("TYPE 3") ||
    n.includes("TYPE -3")// 👈 முக்கியம்
  );
});

const BTPS_list = buildings.filter(b =>
  b.name?.toUpperCase().includes("BTPS")
);

/* ✅ FINAL SUMMARY */
summary.NLCIL = getSum(NLCIL_list);
summary.NLCIC = getSum(NLCIC_list);
summary.NTPL = getSum(NTPL_list);
summary.NUPPL = getSum(NUPPL_list);
summary.BTPS = getSum(BTPS_list);

/* ========================= */
/* FINAL LIST */
/* ========================= */

const list=[
{
name:"NLCIL",
display:"NLCIL RTS",
mw:"2.5MW",
mwClass:"mw-uniform",
today:summary.NLCIL.today,
yesterday:summary.NLCIL.yesterday,
total:summary.NLCIL.total,
path:"/buildings"
},
{
name:"NLCIC",
display:"NLCIL FTS",
mw:"1.0MW",
mwClass:"mw-uniform",
today:summary.NLCIC.today,
yesterday:summary.NLCIC.yesterday,
total:summary.NLCIC.total,
path:"/nlcic"
},
{
name:"NTPL",
display:"NTPL RTS",
mw:"0.3MW",
mwClass:"mw-uniform",
today:summary.NTPL.today,
yesterday:summary.NTPL.yesterday,
total:summary.NTPL.total,
path:"/ntpl"
},
{
name:"NUPPL",
display:"NUPPL RTS",
mw:"0.8MW",
mwClass:"mw-uniform",
today:summary.NUPPL.today,
yesterday:summary.NUPPL.yesterday,
total:summary.NUPPL.total,
path:"/nuppl"
},
{
name:"BTPS",
display:"BTPS RTS",
mw:"0.4MW",
mwClass:"mw-uniform",
today:summary.BTPS.today,
yesterday:summary.BTPS.yesterday,
total:summary.BTPS.total,
path:"/btps"
}
];



setCampusList(list);
localStorage.setItem("campusCache", JSON.stringify(list));
setUpdateTime(
  new Date().toLocaleTimeString("en-IN",{
    hour:"2-digit",
    minute:"2-digit",
    second:"2-digit"
  })
);

}catch(e){
console.log("Mainbuilding error:",e);
}
};

// =====================================================
// START LIVE UPDATE
// =====================================================
useEffect(() => {

  // First load
  fetchData();

  fetchLiveWeather();

  fetchAlerts();


  // Building / Energy data
  const buildingTimer =
    setInterval(
      fetchData,
      10000
    );


  // MQTT Weather + GII
  const liveTimer =
    setInterval(
      fetchLiveWeather,
      5000
    );


  // Inverter Alerts
  const alertTimer =
    setInterval(
      fetchAlerts,
      5000
    );


  return () => {

    clearInterval(
      buildingTimer
    );

    clearInterval(
      liveTimer
    );

    clearInterval(
      alertTimer
    );

  };

}, []);

return(

<div className="dashboard">

<div className="header">

<div className="header-left-new">

<img src={mainlogo} className="header-logo-left"/>

<div className="header-text-block">
<div className="header-client-name">
NLC India Limited
</div>
<div className="header-title">
4MW Rooftop & 1MW Floating Solar System
<span className="header-separator"> | </span>
Online Monitoring
</div>
</div>

<div className="header-supplier-block">
<img src={logo} className="header-logo-left"/>
<div className="epc-text-block">
<div className="epc-label">EPC BY</div>
<div className="header-company epc-company">
SUN Industrial Automations & Solutions Pvt Ltd
</div>
</div>
</div>

</div>

<div className="header-right">

  <button
    className="report-btn"
    onClick={() => navigate("/report")}
>
    📄 PGT SUMMARY REPORT
</button>

<div className="live-container">
<span className="live-dot"></span>
<span className="live-text">LIVE SYSTEM</span>
</div>

<div className="update-container">
<div className="update-label">LAST UPDATE</div>
<div className="update-time">{updateTime}</div>
</div>

<button className="logout" onClick={handleLogout}>
Logout
</button>

</div>

<div className="header-energy-flow"></div>

</div>

{/* =====================================================
    FLOATING INVERTER ALERTS
===================================================== */}

{activeAlerts.length > 0 && (

  <div
  onMouseDown={handleAlertMouseDown}
  style={{
    position: "fixed",
    top: `${alertPosition.top}px`,

  ...(alertPosition.left !== null
    ? { left: `${alertPosition.left}px` }
    : { right: "24px" }
  ),

  width: "420px",
      maxHeight: "280px",
      overflowY: "auto",

      zIndex: 9999,

      background: "rgba(35, 20, 45, 0.97)",
      border: "1px solid #ff3b3b",
      borderRadius: "10px",

      boxShadow: "0 0 18px rgba(255, 40, 40, 0.30)",

      padding: "10px 12px"
    }}
  >

    {/* ALERT HEADER */}

   <div
  
  style={{
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",

    color: "#ff5555",
    fontSize: "14px",
    fontWeight: "700",

    marginBottom: "8px",
    paddingBottom: "7px",

    borderBottom: "1px solid rgba(255, 70, 70, 0.35)"

   
  }}
>

      <span>
        🚨 ACTIVE INVERTER ALERTS
      </span>

      <span
        style={{
          background: "#ff3030",
          color: "#fff",
          borderRadius: "12px",
          padding: "2px 8px",
          fontSize: "11px"
        }}
      >
        {activeAlerts.length}
      </span>

    </div>


    {/* ALERT LIST */}

    {activeAlerts.map((alert) => (

      <div
        key={alert.id}
        style={{
          background: "rgba(0, 0, 0, 0.28)",
          borderRadius: "6px",

          padding: "8px 10px",
          marginBottom: "6px",

          borderLeft: "3px solid #ff3b3b"
        }}
      >

        {/* INVERTER + BUILDING */}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",

            fontSize: "13px",
            marginBottom: "4px"
          }}
        >

          <span
            style={{
              color: "#ff5555",
              fontWeight: "700"
            }}
          >
            {alert.inverterName}
          </span>

          <span
            style={{
              color: "#ffffff"
            }}
          >
            {alert.buildingName}
          </span>

        </div>


        {/* PROBLEM */}

        <div
          style={{
            color:
              alert.type === "INVERTER_OFFLINE"
                ? "#ff5555"
                : "#ffc107",

            fontSize: "12px",
            fontWeight: "600"
          }}
        >

          {alert.type === "INVERTER_OFFLINE"
            ? "OFFLINE"
            : "DATA STUCK"}

          {" — "}

          {alert.reason}

        </div>

      </div>

    ))}

  </div>

)}

<div className="scada-container">

{campusList.map((c,i)=>{

const w = weatherData[c.name] || {};

const showWeather = true;

// MQTT ONLINE CHECK
const isOnline =
    showWeather && w.online;

const irradiance =
    isOnline ? w.irradiance : 0;

const temperature =
    isOnline ? w.temperature : 0;

    const inclinedIrradiance =
    isOnline ? w.inclinedIrradiance : 0;

   const giiOnline =
    giiData.horizontal_irradiance > 0;
return(

<div className="scada-row" key={i}>

<div
  className="panel campus-card"
 onClick={() => {
  navigate(c.path); // ✅ simple navigation மட்டும்
}}
>
<img src={getCampusLogo(c.name)} />
<div>
<div className="value cyan">
{c.display}
<span className={c.mwClass}> {c.mw}</span>
</div>
</div>
</div>

<div 
className="flow-line"
style={{ "--wave-speed": getWaveSpeed(c.today) }}
>
  <svg viewBox="0 0 600 40" preserveAspectRatio="none">

    {/* wave 1 */}
    <path
      className="wave wave1"
      d="M0 20 Q 25 0 50 20 T 100 20 T 150 20 T 200 20 T 250 20 T 300 20 T 350 20 T 400 20 T 450 20 T 500 20 T 550 20 T 600 20"
    />

    {/* wave 2 */}
    <path
      className="wave wave2"
      d="M0 20 Q 25 40 50 20 T 100 20 T 150 20 T 200 20 T 250 20 T 300 20 T 350 20 T 400 20 T 450 20 T 500 20 T 550 20 T 600 20"
    />

    {/* wave 3 */}
    <path
      className="wave wave3"
      d="M0 20 Q 25 10 50 20 T 100 20 T 150 20 T 200 20 T 250 20 T 300 20 T 350 20 T 400 20 T 450 20 T 500 20 T 550 20 T 600 20"
    />

  </svg>

  <div className="energy-particles"></div>

</div>

<div className="panel">

<div className="label icon-label">
  <WiDaySunny className="data-icon today-icon" /> TODAY
</div>
<div className="value green">{c.today.toFixed(0)} kWh</div>
<div className="label icon-label">
  <FaHistory className="data-icon yesterday-icon" /> YESTERDAY
</div>
<div className="value blue">{c.yesterday.toFixed(0)} kWh</div>

</div>

<div 
className="flow-line"
style={{ "--wave-speed": getWaveSpeed(c.today) }}
>
  <svg viewBox="0 0 600 40" preserveAspectRatio="none">

    {/* wave 1 */}
    <path
      className="wave wave1"
      d="M0 20 Q 25 0 50 20 T 100 20 T 150 20 T 200 20 T 250 20 T 300 20 T 350 20 T 400 20 T 450 20 T 500 20 T 550 20 T 600 20"
    />

    {/* wave 2 */}
    <path
      className="wave wave2"
      d="M0 20 Q 25 40 50 20 T 100 20 T 150 20 T 200 20 T 250 20 T 300 20 T 350 20 T 400 20 T 450 20 T 500 20 T 550 20 T 600 20"
    />

    {/* wave 3 */}
    <path
      className="wave wave3"
      d="M0 20 Q 25 10 50 20 T 100 20 T 150 20 T 200 20 T 250 20 T 300 20 T 350 20 T 400 20 T 450 20 T 500 20 T 550 20 T 600 20"
    />

  </svg>

  <div className="energy-particles"></div>

</div>

<div className="panel cumulative-panel">

<div className="label icon-label">
<FaBolt className="data-icon cumulative-icon" /> CUMULATIVE
</div>

<div className="value cyan cumulative-value">
{Number(c.total || 0).toLocaleString("en-IN", {
  maximumFractionDigits: 0
})} kWh
</div>

</div>
{
c.name === "NLCIL" ? (


    
<div className="panel weather-panel gii-panel">

    <div className="weather-title">TA BUILDING</div>

    <div className="gii-item">
    <WiDaySunny className="icon sun" />
    <div>
        <span className="gii-label">
            Horizontal Irradiance
        </span>

       <span className="gii-value green">
{
    giiOnline
        ? `${giiData.horizontal_irradiance} W/m²`
        : "NO LIVE DATA"
}
</span>
    </div>
</div>

   <div className="gii-item">
    <WiThermometer className="icon temp" />
    <div>
        <span className="gii-label">
            Module Temperature
        </span>

       <span className="gii-value blue">
{
    giiOnline
        ? `${giiData.temperature} °C`
        : "--"
}
</span>
    </div>
</div>

    <div className="gii-item">
    <WiDaySunny className="icon sun" />
    <div>
        <span className="gii-label">
            Inclined Irradiance
        </span>

      <span className="gii-value green">
{
    giiOnline
        ? `${giiData.inclined_irradiance} W/m²`
        : "NO LIVE DATA"
}
</span>
    </div>
</div>

</div>


           

) : (

<div
className="flow-line"
style={{ "--wave-speed": getWaveSpeed(c.today) }}
>

<svg viewBox="0 0 600 40" preserveAspectRatio="none">

<path
className="wave wave1"
d="M0 20 Q 25 0 50 20 T 100 20 T 150 20 T 200 20 T 250 20 T 300 20 T 350 20 T 400 20 T 450 20 T 500 20 T 550 20 T 600 20"
/>

<path
className="wave wave2"
d="M0 20 Q 25 40 50 20 T 100 20 T 150 20 T 200 20 T 250 20 T 300 20 T 350 20 T 400 20 T 450 20 T 500 20 T 550 20 T 600 20"
/>

<path
className="wave wave3"
d="M0 20 Q 25 10 50 20 T 100 20 T 150 20 T 200 20 T 250 20 T 300 20 T 350 20 T 400 20 T 450 20 T 500 20 T 550 20 T 600 20"
/>

</svg>

<div className="energy-particles"></div>

</div>

)
}
<div className="panel weather-panel">
     {c.name === "NLCIL" && (
        <div className="weather-title">POWER STATION</div>
    )}

<div className="weather-row">
<WiDaySunny className="icon sun"/>
<div>
<div className="label">IRRADIANCE</div>
<div className="value green">
    {
        showWeather
            ? (
                isOnline
                    ? `${irradiance} W/m²`
                    : "NO LIVE DATA"
              )
            : "0 W/m²"
    }
</div>
</div>
</div>

<div className="weather-row">
<WiThermometer className="icon temp"/>
<div>
<div className="label">TEMPERATURE</div>
<div className="value blue">
    {
        showWeather
            ? (
                isOnline
                    ? `${temperature} °C`
                    : "--"
              )
            : "0 °C"
    }
</div>
</div>
</div>
{(c.name === "NLCIL" ||
  c.name === "NUPPL" ||
  c.name === "BTPS" ||
  c.name === "NTPL") && (
    <div className="weather-row">
        <WiDaySunny className="icon sun"/>
        <div>
            <div className="label">
                INCLINED IRRADIANCE
            </div>

            <div className="value green">
                {
                    isOnline
                        ? `${inclinedIrradiance} W/m²`
                        : "NO LIVE DATA"
                }
            </div>
        </div>
    </div>
)}

</div>

</div>

);

})}

</div>

</div>

);

}