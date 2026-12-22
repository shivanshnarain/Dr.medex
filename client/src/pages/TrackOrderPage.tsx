import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Search,
  CheckCircle2,
  ExternalLink,
  MapPin,
  AlertCircle,
  RefreshCw,
  Truck
} from "lucide-react";

interface ShipGlobalTrackingEvent {
  timestamp: string | null;
  status: string;
  location: string;
  details: string;
}

interface TrackingData {
  orderId: string;
  orderNumber: string;
  carrier: string;
  trackingNumber: string;
  estimatedDays: string;
  trackingUrl: string;
  status: string;
  fulfillmentStatus: string;
  paymentStatus?: string;
  shipglobal?: {
    environment?: string;
    shipmentId?: string | null;
    trackingNumber?: string | null;
    selectedService?: string | null;
    shipmentStatus?: string | null;
    cancellationStatus?: string | null;
    trackingHistory?: ShipGlobalTrackingEvent[];
    lastTrackingUpdate?: string | null;
    lastError?: string | null;
    lastErrorCode?: string | null;
  } | null;
  shippingAddress: {
    fullName: string;
    addressLine1: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  timeline: {
    stage: string;
    title: string;
    timestamp: string | null;
    completed: boolean;
    details: string;
  }[];
  items: {
    title: string;
    quantity: number;
    sku: string;
  }[];
}

export const TrackOrderPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const initialOrderId = searchParams.get("orderId") || "";

  const [orderInput, setOrderInput] = useState(initialOrderId);
  const [trackingData, setTrackingData] = useState<TrackingData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshingLive, setIsRefreshingLive] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [refreshError, setRefreshError] = useState("");

  const fetchTracking = async (orderId: string, forceRefresh = false) => {
    if (!orderId.trim()) return;
    setIsLoading(true);
    setErrorMessage("");
    setRefreshError("");

    try {
      const url = `/api/track/${encodeURIComponent(orderId.trim())}${forceRefresh ? "?refresh=true" : ""}`;
      const res = await fetch(url);
      const data = await res.json();
      if (data.success) {
        setTrackingData(data);
      } else {
        setTrackingData(null);
        setErrorMessage(data.message || "No tracking record located for this Order Number.");
      }
    } catch {
      setErrorMessage("Network error fetching tracking information.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleRefreshShipGlobal = async () => {
    if (!trackingData?.orderNumber) return;
    setIsRefreshingLive(true);
    setRefreshError("");
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(trackingData.orderNumber)}/tracking/refresh`, {
        method: "POST"
      });
      const data = await res.json();
      if (data.success) {
        await fetchTracking(trackingData.orderNumber, false);
      } else {
        setRefreshError(data.message || "Unable to refresh live ShipGlobal tracking.");
      }
    } catch {
      setRefreshError("Network error contacting tracking refresh service.");
    } finally {
      setIsRefreshingLive(false);
    }
  };

  useEffect(() => {
    if (initialOrderId) {
      fetchTracking(initialOrderId);
    }
  }, [initialOrderId]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    fetchTracking(orderInput);
  };

  const sg = trackingData?.shipglobal;
  const sgEvents = sg?.trackingHistory || [];

  return (
    <div className="w-full bg-[#FAFAFA] min-h-screen py-10 sm:py-16">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-8">
        {/* Header */}
        <div className="text-center max-w-xl mx-auto space-y-2.5">
          <span className="text-3xs font-extrabold uppercase tracking-widest text-[#1F7A4D] block">
            International Supply Chain Visibility
          </span>
          <h1 className="text-2xl sm:text-3.5xl font-black text-[#111111] tracking-tight">
            Track Air Freight Shipment
          </h1>
          <p className="text-xs text-neutral-500">
            Real-time status tracking via ShipGlobal & medical supply chain fulfillment stages.
          </p>
        </div>

        {/* Search Bar */}
        <div className="bg-white p-6 rounded-xl border border-[#EAEAEA] shadow-2xs">
          <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <input
                type="text"
                value={orderInput}
                onChange={(e) => setOrderInput(e.target.value.toUpperCase())}
                placeholder="Enter Order Number (e.g. MED-54321)"
                className="w-full pl-10 pr-4 py-3 text-sm font-mono uppercase bg-[#FAFAFA] border border-[#EAEAEA] rounded-xl focus:outline-none focus:border-[#111111] focus:bg-white text-[#111111]"
              />
              <Search size={18} className="absolute left-3.5 top-3.5 text-neutral-400" />
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="px-8 py-3 bg-[#111111] hover:bg-[#1F7A4D] text-white rounded-xl font-bold text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>{isLoading ? "Querying..." : "Track Order"}</span>
            </button>
          </form>

          {errorMessage && (
            <div className="mt-4 p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-700">
              <AlertCircle size={16} />
              <span>{errorMessage}</span>
            </div>
          )}
        </div>

        {/* Tracking Data Results */}
        {trackingData && (
          <div className="space-y-6">
            {/* Top Shipment Card */}
            <div className="bg-white p-6 sm:p-8 rounded-xl border border-[#EAEAEA] shadow-2xs space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-6 border-b border-[#EAEAEA] gap-4">
                <div>
                  <span className="text-3xs font-extrabold uppercase tracking-wider text-neutral-400">Order / Shipment ID</span>
                  <div className="text-xl font-mono font-black text-[#111111]">{trackingData.orderNumber}</div>
                  <div className="text-xs text-neutral-500 mt-1">
                    Carrier: <strong>{trackingData.carrier}</strong>
                    {sg?.selectedService && <span className="ml-1.5 text-[#2D5A4A]">({sg.selectedService})</span>}
                  </div>
                </div>

                <div className="text-left sm:text-right space-y-1">
                  <div className="text-3xs font-extrabold uppercase tracking-wider text-neutral-400">
                    {sg?.trackingNumber ? "ShipGlobal Tracking #" : "Shipment Status"}
                  </div>
                  <div className="text-sm font-mono font-bold text-[#111111]">
                    {sg?.trackingNumber || trackingData.trackingNumber || "Awaiting Dispatch Assignment"}
                  </div>
                  <div className="flex sm:justify-end items-center gap-2 pt-1">
                    {sg?.trackingNumber && (
                      <button
                        type="button"
                        onClick={handleRefreshShipGlobal}
                        disabled={isRefreshingLive}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EAF5EF] hover:bg-[#DCECE3] text-[#2D5A4A] text-2xs font-bold cursor-pointer"
                      >
                        <RefreshCw size={11} className={isRefreshingLive ? "animate-spin" : ""} />
                        <span>{isRefreshingLive ? "Refreshing..." : "Refresh Live Tracking"}</span>
                      </button>
                    )}
                    {trackingData.trackingUrl && trackingData.trackingUrl.startsWith("http") && (
                      <a
                        href={trackingData.trackingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-2xs font-bold text-[#111111] hover:text-[#1F7A4D] hover:underline transition-colors"
                      >
                        <span>Carrier Portal</span>
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {/* ShipGlobal Live Carrier Events */}
              {sg && (
                <div className="p-4 rounded-xl bg-[#FAFAFA] border border-[#EAEAEA] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#2D5A4A]">
                      <Truck size={15} />
                      <span>ShipGlobal Carrier Tracking</span>
                    </div>
                    <div className="flex items-center gap-2 text-2xs">
                      <span className="px-2 py-0.5 rounded bg-white border border-[#EAEAEA] font-bold text-[#111111]">
                        {sg.shipmentStatus || "UNCREATED"}
                      </span>
                      {sg.lastTrackingUpdate && (
                        <span className="text-neutral-500">
                          Updated: {new Date(sg.lastTrackingUpdate).toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>

                  {(refreshError || sg.lastError) && (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-2xs text-amber-800">
                      {refreshError || sg.lastError}
                    </div>
                  )}

                  {sgEvents.length > 0 ? (
                    <div className="space-y-2 pt-1">
                      {sgEvents.map((ev, idx) => (
                        <div key={idx} className="p-2.5 bg-white rounded-lg border border-[#EAEAEA] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-2xs">
                          <div>
                            <span className="font-bold text-[#111111]">{ev.status}</span>
                            {ev.location && <span className="text-neutral-500"> · {ev.location}</span>}
                            {ev.details && <div className="text-neutral-500 mt-0.5">{ev.details}</div>}
                          </div>
                          {ev.timestamp && (
                            <div className="font-mono text-3xs text-neutral-400">
                              {new Date(ev.timestamp).toLocaleString()}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-2xs text-neutral-500">
                      {sg.trackingNumber
                        ? "Shipment assigned in ShipGlobal. No carrier scan events have been reported yet."
                        : "ShipGlobal tracking number will appear here once dispatch is created."}
                    </p>
                  )}
                </div>
              )}

              {/* 7-Step Order Fulfillment Timeline */}
              <div>
                <h3 className="text-xs font-bold text-[#111111] uppercase tracking-wider mb-6">
                  Medical Supply Chain Stages
                </h3>

                <div className="space-y-6 relative pl-6 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-[#EAEAEA]">
                  {trackingData.timeline.map((event, idx) => (
                    <div key={idx} className="relative group">
                      <div
                        className={`absolute -left-6 top-0.5 w-4.5 h-4.5 rounded-full border-2 flex items-center justify-center text-3xs ${
                          event.completed
                            ? "bg-[#1F7A4D] border-[#1F7A4D] text-white"
                            : "bg-white border-[#EAEAEA] text-neutral-300"
                        }`}
                      >
                        {event.completed && <CheckCircle2 size={12} />}
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between">
                        <div className="text-xs font-bold text-[#111111]">{event.title}</div>
                        {event.timestamp && (
                          <div className="text-3xs font-mono text-neutral-400">
                            {new Date(event.timestamp).toLocaleString()}
                          </div>
                        )}
                      </div>
                      <p className="text-2xs text-neutral-500 mt-1 leading-relaxed">{event.details}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Destination & Equipment Snapshot */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-6 border-t border-[#EAEAEA] text-xs">
                <div className="p-5 bg-[#FAFAFA] rounded-xl border border-[#EAEAEA] space-y-1.5">
                  <div className="font-bold text-[#111111] flex items-center gap-1.5 mb-1 text-2xs uppercase tracking-wider">
                    <MapPin size={14} className="text-[#1F7A4D]" />
                    <span>Destination Address</span>
                  </div>
                  <div className="text-[#111111] font-semibold">{trackingData.shippingAddress?.fullName}</div>
                  <div className="text-neutral-600">{trackingData.shippingAddress?.addressLine1}</div>
                  <div className="text-neutral-600">
                    {trackingData.shippingAddress?.city}, {trackingData.shippingAddress?.state} {trackingData.shippingAddress?.postalCode}
                  </div>
                  <div className="text-[#111111] font-bold">{trackingData.shippingAddress?.country}</div>
                </div>

                <div className="p-5 bg-[#FAFAFA] rounded-xl border border-[#EAEAEA] space-y-2.5">
                  <div className="font-bold text-[#111111] text-2xs uppercase tracking-wider">
                    Package Manifest
                  </div>
                  <div className="space-y-1.5">
                    {trackingData.items.map((it, i) => (
                      <div key={i} className="flex justify-between text-2xs">
                        <span className="font-medium text-neutral-700 truncate max-w-xs">{it.title}</span>
                        <span className="font-mono text-neutral-400 whitespace-nowrap">x{it.quantity}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
