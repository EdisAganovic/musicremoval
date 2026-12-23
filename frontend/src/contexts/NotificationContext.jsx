/**
 * NOTIFICATIONCONTEXT.JSX - Notification State Management
 * 
 * ROLE: Centralized notification state and operations via React Context
 * 
 * PROVIDES:
 *   - notifications: Array of all notifications
 *   - unreadCount: Count of unread notifications
 *   - isOpen: Panel visibility state
 *   - setIsOpen: Setter for panel state
 *   - fetchNotifications: Manual refresh function
 *   - markAllRead: Mark all as read
 *   - markSingleRead: Mark single notification as read
 *   - clearAll: Clear all notifications
 *   - getNotificationIcon: Icon emoji by type
 *   - getNotificationColor: CSS classes by type
 * 
 * FEATURES:
 *   - Auto-polling every 3 seconds
 *   - Optimistic UI updates (immediate state change before API response)
 *   - Type-based styling (success/error/warning/info)
 * 
 * API ENDPOINTS:
 *   - GET /api/notifications - Fetch notifications + unread count
 *   - POST /api/notifications/mark-read - Mark all as read
 *   - POST /api/notifications/mark-single-read - Mark single as read
 *   - POST /api/notifications/clear - Clear all
 * 
 * USAGE:
 *   import { useNotifications } from './NotificationContext';
 *   const { notifications, unreadCount, markAllRead } = useNotifications();
 * 
 * DEPENDENCIES:
 *   - axios: HTTP client
 */
import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { BACKEND_URL } from '../config';
import { useLiveEvents } from './LiveEventsContext';

const NotificationContext = createContext();

// eslint-disable-next-line react-refresh/only-export-components -- context + hook co-location is intentional
export const useNotifications = () => {
    const context = useContext(NotificationContext);
    if (!context) {
        throw new Error('useNotifications must be used within NotificationProvider');
    }
    return context;
};

export const NotificationProvider = ({ children }) => {
    const { connected: wsConnected, notifications: wsNotifications, unreadCount: wsUnreadCount } = useLiveEvents();
    const [notifications, setNotifications] = useState([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [isOpen, setIsOpen] = useState(false);
    const [isFetching, setIsFetching] = useState(false);

    useEffect(() => {
        if (wsConnected) {
            setNotifications(wsNotifications);
            setUnreadCount(wsUnreadCount);
        }
    }, [wsConnected, wsNotifications, wsUnreadCount]);

    const isFetchingRef = useRef(false);

    // Fetch notifications
    const fetchNotifications = useCallback(async (isManual = false) => {
        // Prevent overlapping fetches unless manual refresh
        if (isFetchingRef.current && !isManual) return;

        // Skip polling if tab is hidden to save resources
        if (!isManual && document.hidden) return;

        try {
            isFetchingRef.current = true;
            setIsFetching(true);
            const response = await axios.get(`${BACKEND_URL}/api/notifications`);
            setNotifications(response.data.notifications || []);
            setUnreadCount(response.data.unread_count || 0);
        } catch (err) {
            console.error("Failed to fetch notifications", err);
        } finally {
            isFetchingRef.current = false;
            setIsFetching(false);
        }
    }, []);

    // Initial fetch and fallback polling (disabled when WebSocket is connected)
    useEffect(() => {
        if (wsConnected) return;

        // Initial load
        fetchNotifications(true);

        // Smart polling: only when the document is visible
        const interval = setInterval(() => {
            if (!document.hidden) {
                fetchNotifications();
            }
        }, 4000); // 4s for better battery/network efficiency

        return () => clearInterval(interval);
    }, [fetchNotifications, wsConnected]);

    // Mark all as read
    const markAllRead = async () => {
        try {
            await axios.post(`${BACKEND_URL}/api/notifications/mark-read`);
            setUnreadCount(0);
            setNotifications(prev => prev.map(n => ({ ...n, read: true })));
        } catch (err) {
            console.error("Failed to mark notifications as read", err);
        }
    };

    // Mark single as read
    const markSingleRead = async (id) => {
        try {
            await axios.post(`${BACKEND_URL}/api/notifications/mark-single-read`, { id });
            setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
            setUnreadCount(prev => Math.max(0, prev - 1));
        } catch (err) {
            console.error("Failed to mark notification as read", err);
        }
    };

    // Clear all notifications
    const clearAll = async () => {
        try {
            await axios.post(`${BACKEND_URL}/api/notifications/clear`);
            setNotifications([]);
            setUnreadCount(0);
        } catch (err) {
            console.error("Failed to clear notifications", err);
        }
    };

    // Get notification icon based on type
    const getNotificationIcon = (type) => {
        switch (type) {
            case 'success': return '✅';
            case 'error': return '❌';
            case 'warning': return '⚠️';
            default: return 'ℹ️';
        }
    };

    // Get notification color based on type
    const getNotificationColor = (type) => {
        switch (type) {
            case 'success': return 'border-emerald-500/30 bg-emerald-500/5';
            case 'error': return 'border-red-500/30 bg-red-500/5';
            case 'warning': return 'border-amber-500/30 bg-amber-500/5';
            default: return 'border-blue-500/30 bg-blue-500/5';
        }
    };

    return (
        <NotificationContext.Provider value={{
            notifications,
            unreadCount,
            isOpen,
            isFetching,
            setIsOpen,
            fetchNotifications,
            markAllRead,
            markSingleRead,
            clearAll,
            getNotificationIcon,
            getNotificationColor
        }}>
            {children}
        </NotificationContext.Provider>
    );
};
