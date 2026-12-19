import React from 'react';

// Небольшие локальные векторные пиктограммы. Не требуют установки npm-пакета.
function makeIcon(name, draw) {
  function Icon({size=24, color='currentColor', strokeWidth=1.8, className='', ...props}) {
    return <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
      {...props}
    >{draw()}</svg>;
  }
  Icon.displayName=name;
  return Icon;
}

export const Radar=makeIcon('Radar',()=><>
  <circle cx="12" cy="12" r="9"/>
  <circle cx="12" cy="12" r="5"/>
  <path d="M12 12 20 4"/>
  <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/>
</>);
export const Activity=makeIcon('Activity',()=><path d="M2 12h5l3-7 4 14 3-7h5"/>);
export const Database=makeIcon('Database',()=><>
  <ellipse cx="12" cy="5.5" rx="8" ry="3"/>
  <path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>
</>);
export const Boxes=makeIcon('Boxes',()=><>
  <path d="m12 2 4 2.4V9L12 11 8 9V4.4ZM7 11 3 13.4V18l4 2.5 4-2.5v-4.6ZM17 11l-4 2.4V18l4 2.5 4-2.5v-4.6Z"/>
  <path d="m8 4.4 4 2.5 4-2.5M12 6.9V11M3 13.4l4 2.5 4-2.5M7 16v4.5M13 13.4l4 2.5 4-2.5M17 16v4.5"/>
</>);
export const ChartNoAxesCombined=makeIcon('ChartNoAxesCombined',()=><>
  <path d="M5 19v-5M10 19v-8M15 19v-5M20 19V9"/>
  <path d="m3 10 6-5 5 3 7-5"/>
</>);
export const Settings2=makeIcon('Settings2',()=><>
  <path d="M3 7h9m4 0h5M3 17h4m4 0h10"/>
  <circle cx="14" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>
</>);
export const Server=makeIcon('Server',()=><>
  <rect x="3" y="3" width="18" height="7" rx="2"/>
  <rect x="3" y="14" width="18" height="7" rx="2"/>
  <path d="M7 6.5h.2M7 17.5h.2M11 6.5h6M11 17.5h6"/>
</>);
export const RefreshCw=makeIcon('RefreshCw',()=><>
  <path d="M20 8a8.2 8.2 0 0 0-14-2L3 9m0 0V3m0 6h6M4 16a8.2 8.2 0 0 0 14 2l3-3m0 0v6m0-6h-6"/>
</>);
export const Sun=makeIcon('Sun',()=><>
  <circle cx="12" cy="12" r="4"/>
  <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.6 4.6l2 2M17.4 17.4l2 2M19.4 4.6l-2 2M6.6 17.4l-2 2"/>
</>);
export const Moon=makeIcon('Moon',()=><path d="M20.5 15.1A8.8 8.8 0 0 1 8.9 3.5 9 9 0 1 0 20.5 15.1Z"/>);
export const ChevronDown=makeIcon('ChevronDown',()=><path d="m6 9 6 6 6-6"/>);
export const ChevronLeft=makeIcon('ChevronLeft',()=><path d="m15 6-6 6 6 6"/>);
export const ChevronRight=makeIcon('ChevronRight',()=><path d="m9 6 6 6-6 6"/>);
export const ArrowUpRight=makeIcon('ArrowUpRight',()=><path d="M6 18 18 6M8 6h10v10"/>);
export const X=makeIcon('X',()=><path d="m6 6 12 12M18 6 6 18"/>);
export const TriangleAlert=makeIcon('TriangleAlert',()=><>
  <path d="M10.6 4.1a1.6 1.6 0 0 1 2.8 0l8 14.1a1.5 1.5 0 0 1-1.3 2.2H3.9a1.5 1.5 0 0 1-1.3-2.2Z"/>
  <path d="M12 9v4.5"/><circle cx="12" cy="17" r=".7" fill="currentColor" stroke="none"/>
</>);
export const ExternalLink=makeIcon('ExternalLink',()=><>
  <path d="M13 4h7v7M20 4l-9 9"/>
  <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>
</>);
