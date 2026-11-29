
"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  collection,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from "firebase/firestore";

import DashboardNav from "./DashboardNav";

import AttractionCard, {
  type Attraction,
} from "./components/AttractionCard";

import AttractionDetailsModal from "./components/AttractionDetailsModal";

import BookingModal, {
  type BookingDetails,
  type DailyBookingActivity,
} from "./components/BookingModal";

import PaymentModal from "./components/PaymentModal";
import { getPaymentQrCodes, type PaymentMethod } from "../lib/qrPayment";

import { auth, db } from "../lib/firebase";
import { useLiveCollection } from "../lib/firestore";
import type { AttractionRecord } from "../lib/models";
import { getDailyBookingActivity } from "./components/bookingActivity";

// ============================================
// TYPES
// ============================================

type AttractionFilter = "all" | "paid" | "free";

// ============================================
// DASHBOARD PAGE
// ============================================

export default function DashboardPage() {
  const router = useRouter();
  const {
    records: attractionRecords,
    loading: attractionsLoading,
    error: attractionsError,
  } = useLiveCollection<AttractionRecord>("attractions", true);
  const attractions: Attraction[] = attractionRecords
    .filter((record) => record.isActive !== false && record.isPublished !== false)
    .sort(
      (a, b) =>
        (a.displayOrder ?? Number.MAX_SAFE_INTEGER) -
        (b.displayOrder ?? Number.MAX_SAFE_INTEGER)
    )
    .map((record) => ({
    id: record.id,
    name: record.name ?? "",
    tagline: record.tagline,
    description: record.description ?? "",
    fullDescription: record.fullDescription,
    price: typeof record.entranceFee === "number" ? record.entranceFee : null,
    duration: record.duration,
    currentVisitors:
      typeof record.currentVisitors === "number" ? record.currentVisitors : null,
    maxCapacity: typeof record.capacity === "number" ? record.capacity : null,
    capacityIsPreview: record.capacityIsPreview !== false,
    schedule: record.schedule ?? "",
    img: record.img,
    badge: record.badge,
    type: record.type === "Paid" ? "paid" : "free",
    highlights: record.highlights,
    status: record.status === "Closed" ? "Closed" : "Open",
  }));
  // ==========================================
  // STATES
  // ==========================================

  const [filter, setFilter] =
    useState<AttractionFilter>("all");

  const [selectedAttractionId, setSelectedAttractionId] = useState<string | null>(null);
  const selectedAttraction = attractions.find(({ id }) => id === selectedAttractionId);

  const [showBookingModal, setShowBookingModal] =
    useState(false);

  const [showPaymentModal, setShowPaymentModal] =
    useState(false);

  const pendingBookingId = useRef<string | null>(null);
  const [currentBooking, setCurrentBooking] =
    useState<BookingDetails | null>(null);

  const [paymentError, setPaymentError] =
    useState<string | null>(null);
  const [bookingSuccessMessage, setBookingSuccessMessage] =
    useState<string | null>(null);

  // ==========================================
  // FILTER ATTRACTIONS
  // ==========================================

  const filteredAttractions = attractions.filter(
    (attraction) => {
      if (filter === "all") {
        return true;
      }

      return attraction.type === filter;
    }
  );

  // ==========================================
  // OPEN ATTRACTION DETAILS
  // ==========================================

  const handleViewDetails = (
    attraction: Attraction
  ) => {
    setSelectedAttractionId(attraction.id);

    setShowBookingModal(false);
    setShowPaymentModal(false);

    setCurrentBooking(null);
    setPaymentError(null);
    setBookingSuccessMessage(null);
  };

  // ==========================================
  // CLOSE ATTRACTION DETAILS
  // ==========================================

  const handleCloseDetails = () => {
    setSelectedAttractionId(null);

    setShowBookingModal(false);
    setShowPaymentModal(false);

    setCurrentBooking(null);
    setPaymentError(null);
  };

  // ==========================================
  // OPEN BOOKING MODAL
  // ==========================================

  const handleBookNow = () => {
    if (!selectedAttraction) {
      return;
    }

    if (
      selectedAttraction.status !== "Open" ||
      (selectedAttraction.type === "paid" && selectedAttraction.price === null) ||
      (selectedAttraction.type === "free" && selectedAttraction.maxCapacity === null)
    ) {
      return;
    }

    setCurrentBooking(null);
    setPaymentError(null);

    setShowBookingModal(true);
    setShowPaymentModal(false);
  };

  // ==========================================
  // CLOSE BOOKING MODAL
  // ==========================================

  const handleCloseBooking = () => {
    setShowBookingModal(false);
  };

  // ==========================================
  // PROCEED TO PAYMENT
  // ==========================================

  const handleProceedToPayment = (
    booking: BookingDetails
  ) => {
    if (!selectedAttraction) {
      return;
    }

    if (
      booking.attractionId !== selectedAttraction.id
    ) {
      return;
    }

    pendingBookingId.current = doc(collection(db, "bookings")).id;
    setCurrentBooking(booking);

    setPaymentError(null);

    setShowBookingModal(false);
    setShowPaymentModal(true);
  };

  // ==========================================
  // CLOSE PAYMENT MODAL
  // ==========================================

  const handleClosePayment = () => {
    setShowPaymentModal(false);
    setPaymentError(null);
  };

  const handleProcessPayment = async (
    booking: BookingDetails,
    method: PaymentMethod,
    reference: string
  ) => {
    const user = auth.currentUser;
    const bookingId = pendingBookingId.current;
    if (!user || !bookingId) throw new Error("Sign in to submit your payment reference.");

    const attraction = attractions.find(({ id }) => id === booking.attractionId);
    const qr = getPaymentQrCodes();
    const expectedAmount = attraction && attraction.price !== null
      ? attraction.price * booking.numberOfVisitors
      : null;
    if (!attraction || attraction.status !== "Open" || attraction.type !== "paid" ||
        !qr[method] || !Number.isInteger(booking.numberOfVisitors) || booking.numberOfVisitors < 1 ||
        !Number.isFinite(booking.pricePerPerson) || booking.pricePerPerson !== attraction.price ||
        expectedAmount === null || booking.totalAmount !== expectedAmount) {
      throw new Error("QR payment is unavailable for this booking.");
    }

    const bookingRef = doc(db, "bookings", bookingId);
    await setDoc(bookingRef, {
      userId: user.uid,
      visitor: user.displayName || user.email || "Visitor",
      email: user.email ?? "",
      attractionId: booking.attractionId,
      attractionName: booking.attractionName,
      bookingDate: booking.bookingDate,
      bookingTime: booking.bookingTime,
      numberOfVisitors: booking.numberOfVisitors,
      amount: booking.totalAmount,
      status: "pending",
      paymentStatus: "pending",
      paymentMethod: method,
      transactionReference: reference,
      createdAt: serverTimestamp(),
    }).catch(async (error) => {
      const existing = (await getDoc(bookingRef).catch(() => null))?.data();
      if (existing?.userId === user.uid && existing.paymentMethod === method &&
          existing.transactionReference === reference) return;
      console.error("Unable to submit payment reference:", error);
      throw new Error("Unable to submit your reference. Check your connection and retry using the same reference.");
    });

    router.push("/dashboard/bookings");
  };

  const handleCreateFreeBooking = async (booking: BookingDetails) => {
    const user = auth.currentUser;
    if (!user) {
      throw new Error("Sign in before booking a visit.");
    }

    const attraction = attractions.find(({ id }) => id === booking.attractionId);
    if (
      !attraction ||
      attraction.id !== selectedAttraction?.id ||
      attraction.type !== "free" ||
      attraction.status !== "Open" ||
      attraction.maxCapacity === null ||
      booking.totalAmount !== 0 ||
      !Number.isInteger(booking.numberOfVisitors) ||
      booking.numberOfVisitors < 1 ||
      booking.numberOfVisitors > attraction.maxCapacity
    ) {
      throw new Error("This attraction cannot accept that booking.");
    }

    const bookingRef = doc(collection(db, "bookings"));
    await setDoc(bookingRef, {
      userId: user.uid,
      visitor: user.displayName || user.email || "Visitor",
      email: user.email ?? "",
      attractionId: attraction.id,
      attractionName: attraction.name,
      bookingDate: booking.bookingDate,
      bookingTime: booking.bookingTime,
      numberOfVisitors: booking.numberOfVisitors,
      amount: 0,
      status: "confirmed",
      paymentStatus: "free",
      ticketCode: crypto.randomUUID().toUpperCase(),
      ticketStatus: "active",
      visitStatus: "outside",
      createdAt: serverTimestamp(),
    });

    setShowBookingModal(false);
    setSelectedAttractionId(null);
    setBookingSuccessMessage(
      "Your free visit is booked. Show the QR ticket in My Bookings when you arrive."
    );
  };

  // ==========================================
  // DAILY BOOKING ACTIVITY CALLBACK
  // ==========================================

  const handleGetDailyBookingActivity = useCallback(
    async (
      date: string
    ): Promise<DailyBookingActivity> => {
      const userId = auth.currentUser?.uid;
      if (!userId) {
        throw new Error("Sign in to view your booking activity.");
      }
      return getDailyBookingActivity(date, userId);
    },
    []
  );

  // ==========================================
  // RENDER
  // ==========================================

  return (
    <>
      {/* ======================================
          DASHBOARD NAVIGATION
      ====================================== */}

      <DashboardNav />

      {/* ======================================
          MAIN DASHBOARD
      ====================================== */}

      <main className="min-h-screen bg-gray-50 pt-28 pb-16 px-6">
        <div className="max-w-7xl mx-auto">

          {/* ==================================
              HEADER
          ================================== */}

          <div className="mb-8">
            <h1
              className="text-4xl font-bold text-gray-900 mb-3"
              style={{
                fontFamily: "var(--font-montemaria-sans)",
              }}
            >
              Monte Maria{" "}
              <span className="text-brand-red italic">
                Attractions
              </span>
            </h1>

            <p
              className="text-gray-600 text-lg"
              style={{
                fontFamily: "var(--font-montemaria-sans)",
              }}
            >
              Explore our sacred sites and
              unforgettable experiences
            </p>
          </div>

          {bookingSuccessMessage && (
            <p
              role="status"
              className="mb-6 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800"
            >
              {bookingSuccessMessage}{" "}
              <Link href="/dashboard/bookings" className="font-semibold underline">
                View QR ticket
              </Link>
            </p>
          )}

          {/* ==================================
              FILTER BUTTONS
          ================================== */}

          <div className="flex flex-wrap gap-3 mb-8">

            {/* ALL ATTRACTIONS */}

            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`px-6 py-2.5 rounded-full text-sm font-medium transition-all ${
                filter === "all"
                  ? "bg-gray-800 text-white"
                  : "bg-white text-gray-700 border border-gray-300 hover:border-gray-500"
              }`}
            >
              All Attractions
            </button>

            {/* PAID ATTRACTIONS */}

            <button
              type="button"
              onClick={() => setFilter("paid")}
              className={`px-6 py-2.5 rounded-full text-sm font-medium transition-all ${
                filter === "paid"
                  ? "bg-gray-800 text-white"
                  : "bg-white text-gray-700 border border-gray-300 hover:border-gray-500"
              }`}
            >
              Paid Attractions
            </button>

            {/* FREE ATTRACTIONS */}

            <button
              type="button"
              onClick={() => setFilter("free")}
              className={`px-6 py-2.5 rounded-full text-sm font-medium transition-all ${
                filter === "free"
                  ? "bg-gray-800 text-white"
                  : "bg-white text-gray-700 border border-gray-300 hover:border-gray-500"
              }`}
            >
              Free Attractions
            </button>
          </div>

          {/* ==================================
              ATTRACTION CARDS
          ================================== */}

          {attractionsLoading ? (
            <div className="rounded-2xl border border-gray-200 bg-white p-12 text-center text-sm text-gray-500">
              Loading attractions…
            </div>
          ) : attractionsError ? (
            <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-12 text-center text-sm text-red-700">
              {attractionsError}
            </div>
          ) : filteredAttractions.length > 0 ? (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">

              {filteredAttractions.map(
                (attraction) => (
                  <AttractionCard
                    key={attraction.id}
                    attraction={attraction}
                    onClick={() =>
                      handleViewDetails(
                        attraction
                      )
                    }
                  />
                )
              )}

            </div>
          ) : (
            <div className="bg-white border border-gray-200 rounded-2xl p-12 text-center">
              <h2 className="text-xl font-semibold text-gray-800 mb-2">
                No Attractions Found
              </h2>

              <p className="text-sm text-gray-500">
                There are currently no
                attractions in this category.
              </p>
            </div>
          )}

          {/* ==================================
              FOOTER NOTE
          ================================== */}

          <div className="mt-12 text-center">
            <p className="text-xs text-gray-400">
              Discover the beauty, faith,
              and unforgettable experiences
              of Monte Maria.
            </p>
          </div>

        </div>
      </main>

      {/* ======================================
          ATTRACTION DETAILS MODAL
      ====================================== */}

      {selectedAttraction &&
        !showBookingModal &&
        !showPaymentModal && (
          <AttractionDetailsModal
            key={selectedAttraction.id}
            attraction={selectedAttraction}
            onClose={handleCloseDetails}
            onBookNow={handleBookNow}
          />
        )}

      {/* ======================================
          BOOKING MODAL
      ====================================== */}

      {selectedAttraction &&
        showBookingModal &&
        !showPaymentModal && (
          <BookingModal
            attraction={selectedAttraction}
            onClose={handleCloseBooking}
            onProceedToPayment={
              handleProceedToPayment
            }
            onCreateFreeBooking={handleCreateFreeBooking}
            getDailyBookingActivity={
              handleGetDailyBookingActivity
            }
          />
        )}

      {/* ======================================
          PAYMENT MODAL
      ====================================== */}

      {currentBooking &&
        showPaymentModal && (
          <PaymentModal
            booking={currentBooking}
            onClose={handleClosePayment}
            onProcessPayment={
              handleProcessPayment
            }
          />
        )}

      {/* ======================================
          PAYMENT ERROR NOTICE
      ====================================== */}

      {paymentError &&
        !showPaymentModal && (
          <div
            className="fixed bottom-5 right-5 z-[70] max-w-sm rounded-xl border border-amber-200 bg-amber-50 p-4 shadow-lg"
            role="alert"
          >
            <div className="flex items-start gap-3">
              <p className="flex-1 text-sm text-amber-900">
                {paymentError}
              </p>

              <button
                type="button"
                onClick={() =>
                  setPaymentError(null)
                }
                className="text-amber-800 hover:text-amber-950"
                aria-label="Dismiss notice"
              >
                ×
              </button>
            </div>
          </div>
        )}
    </>
  );
}
