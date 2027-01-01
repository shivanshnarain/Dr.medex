import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Search,
  CheckCircle2,
  ExternalLink,
  MapPin,
  AlertCircle
} from "lucide-react";

interface TrackingData {
  orderId: string;
  orderNumber: string;
  shippingType?: string;
  carrier: string;
  trackingNumber: string;
  estimatedDays: string | null;
  estimatedDelivery?: string | null;
  trackingUrl: string;
  status: string;
  fulfillmentStatus: string;
  shippingAddress: {
    fullName: string;
    addressLine1: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    countryCode?: string;
  };
  shipglobal?: {
    shippingType?: string;
    shippingPartner?: string;
    selectedService?: string;
    trackingNumber?: string;
    shipmentStatus?: string;
    shipmentStatusLabel?: string;
    customerStatusDescription?: string;
    estimatedDelivery?: string | null;
    cancellationStatus?: string | null;
    latestTrackingEvent?: {
      timestamp: string | null;
      status: string;
      location: string;
      details: string;
    } | null;
    trackingHistory?: Array<{
      timestamp: string | null;
      status: string;
      location: string;
      details: string;
    }>;
    lastTrackingUpdate?: string | null;
  } | null;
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
  const initialOrderId = searchParams.get("orderId") || "MC-84920";

  const [orderInput, setOrderInput] = useState(initialOrderId);
  const [trackingData, setTrackingData] = useState<TrackingData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const fetchTracking = async (orderId: string, refresh = false) => {
    if (!orderId.trim()) return;
    setIsLoading(true);
    setErrorMessage("");

    try {
      const res = await fetch(`/api/track/${encodeURIComponent(orderId.trim())}${refresh ? "?refresh=1" : ""}`);
      const data = await res.json();
      if (data.success) {
        setTrackingData(data);
      } else {
        setTrackingData(null);
        setErrorMessage(data.message || "No tracking record located for this Order Number.");
      }
    } catch (err) {
      setErrorMessage("Network error fetching tracking information.");
    } finally {
      setIsLoading(false);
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
            Real-time status tracking for hospital orders, custom crating, and international customs clearance.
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
                placeholder="Enter Order Number (e.g. MC-84920)"
                className="w-full pl-10 pr-4 py-3 text-sm font-mono uppercase bg-[#FAFAFA] border border-[#EAEAEA] rounded-xl focus:outline-none focus:border-[#111111] focus:bg-white text-[#111111]"
              />
              <Search size={18} className="absolute left-3.5 top-3.5 text-neutral-400" />
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="px-8 py-3 bg-[#111111] hover:bg-[#1F7A4D] text-white rounded-xl font-bold text-xs transition-colors flex items-center justify-center gap-2"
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
                  <span className="text-3xs font-extrabold uppercase tracking-wider text-neutral-400">Shipment ID</span>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xl font-mono font-black text-[#111111]">{trackingData.orderNumber}</span>
                    {trackingData.shippingType && (
                      <span className="px-2 py-0.5 rounded bg-[#EAF5EF] text-[#145A38] text-[10px] font-bold uppercase">
                        {trackingData.shippingType}
                      </span>
                    )}
                    {trackingData.shipglobal?.shipmentStatusLabel && (
                      <span className="px-2 py-0.5 rounded bg-neutral-100 text-neutral-800 text-[10px] font-bold">
                        {trackingData.shipglobal.shipmentStatusLabel}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-neutral-500 mt-1">
                    Partner: <strong>{trackingData.shipglobal?.shippingPartner || trackingData.carrier}</strong>
                    {trackingData.estimatedDelivery ? (
                      <> · Estimated Delivery: <strong>{trackingData.estimatedDelivery}</strong></>
                    ) : null}
                  </div>
                  {trackingData.shipglobal?.customerStatusDescription && (
                    <div className="text-2xs text-neutral-600 mt-1">{trackingData.shipglobal.customerStatusDescription}</div>
                  )}
                </div>

                <div className="text-left sm:text-right">
                  <div className="text-3xs font-extrabold uppercase tracking-wider text-neutral-400">AWB Tracking #</div>
                  <div className="text-sm font-mono font-bold text-[#111111]">
                    {trackingData.trackingNumber || "Awaiting dispatch"}
                  </div>
                  <div className="mt-1 flex items-center sm:justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => fetchTracking(trackingData.orderNumber, true)}
                      disabled={isLoading}
                      className="text-2xs font-bold text-[#2D5A4A] hover:underline cursor-pointer"
                    >
                      Refresh Tracking
                    </button>
                    {trackingData.trackingUrl && (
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

              {/* 7-Step Visual Timeline */}
              <div>
                <h3 className="text-xs font-bold text-[#111111] uppercase tracking-wider mb-6">
                  Medical Supply Chain Stages
                </h3>

                <div className="space-y-6 relative pl-6 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-[#EAEAEA]">
                  {trackingData.timeline.map((event, idx) => (
                    <div key={idx} className="relative group">
                      {/* Timeline dot */}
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

              {trackingData.shipglobal?.latestTrackingEvent && (
                <div className="p-4 rounded-xl bg-[#EAF5EF]/60 border border-[#7AA05A]/40 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-3xs font-extrabold uppercase tracking-wider text-[#2D5A4A]">Latest Tracking Event</div>
                    <div className="font-bold text-[#111111] mt-0.5">
                      {trackingData.shipglobal.latestTrackingEvent.status}
                      {trackingData.shipglobal.latestTrackingEvent.location ? ` · ${trackingData.shipglobal.latestTrackingEvent.location}` : ""}
                    </div>
                    {trackingData.shipglobal.latestTrackingEvent.details && (
                      <div className="text-2xs text-neutral-600">{trackingData.shipglobal.latestTrackingEvent.details}</div>
                    )}
                  </div>
                  {trackingData.shipglobal.lastTrackingUpdate && (
                    <div className="text-3xs font-mono text-neutral-500">
                      Updated {new Date(trackingData.shipglobal.lastTrackingUpdate).toLocaleString()}
                    </div>
                  )}
                </div>
              )}

              {trackingData.shipglobal?.trackingHistory && trackingData.shipglobal.trackingHistory.length > 0 && (
                <div className="pt-5 border-t border-[#EAEAEA]">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-bold text-[#2D5A4A] uppercase tracking-wider">
                      Live Carrier Scan History ({trackingData.shipglobal.shipmentStatusLabel || trackingData.shipglobal.shipmentStatus})
                    </h3>
                    {trackingData.shipglobal.lastTrackingUpdate && (
                      <span className="text-3xs font-mono text-neutral-400">
                        Updated {new Date(trackingData.shipglobal.lastTrackingUpdate).toLocaleString()}
                      </span>
                    )}
                  </div>
                  <div className="space-y-2.5">
                    {trackingData.shipglobal.trackingHistory.map((ev, idx) => (
                      <div key={idx} className="p-3 rounded-lg bg-[#FAFAFA] border border-[#EAEAEA] text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                        <div>
                          <span className="font-bold text-[#111111]">{ev.status}</span>
                          {ev.location ? <span className="text-neutral-500"> · {ev.location}</span> : null}
                          {ev.details ? <div className="text-2xs text-neutral-600 mt-0.5">{ev.details}</div> : null}
                        </div>
                        {ev.timestamp && (
                          <div className="text-3xs font-mono text-neutral-400 shrink-0">
                            {new Date(ev.timestamp).toLocaleString()}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Destination & Equipment Snapshot */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-6 border-t border-[#EAEAEA] text-xs">
                <div className="p-5 bg-[#FAFAFA] rounded-xl border border-[#EAEAEA] space-y-1.5">
                  <div className="font-bold text-[#111111] flex items-center gap-1.5 mb-1 text-2xs uppercase tracking-wider">
                    <MapPin size={14} className="text-[#1F7A4D]" />
                    <span>Destination Hospital Address</span>
                  </div>
                  <div className="text-[#111111] font-semibold">{trackingData.shippingAddress.fullName}</div>
                  <div className="text-neutral-600">{trackingData.shippingAddress.addressLine1}</div>
                  <div className="text-neutral-600">
                    {trackingData.shippingAddress.city}, {trackingData.shippingAddress.state} {trackingData.shippingAddress.postalCode}
                  </div>
                  <div className="text-[#111111] font-bold">{trackingData.shippingAddress.country}</div>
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
