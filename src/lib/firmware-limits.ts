/**
 * Constants shared by the firmware updater and the request proxy. Kept free of
 * Node imports so proxy.ts can use them.
 */

/** One OTA app slot in firmware/platformio.ini's min_spiffs.csv (0x1E0000). */
export const APP_SLOT_BYTES = 0x1e0000;

/** The upload route: the only place a non-JSON body (the raw .bin) is accepted. */
export const FIRMWARE_UPLOAD_PATH = "/api/firmware";

/** Board tag the firmware embeds in its build marker (see FW_BOARD in main.cpp). */
export const FIRMWARE_BOARD = "cyd-2432s029";

/** Same bounds the device portal enforces on its OTA password. */
export const OTA_PASSWORD_MIN = 8;
export const OTA_PASSWORD_MAX = 32;
