/* Google Analytics 4 Measurement ID for usage stats (see README → Privacy).
 *
 * v2 ships with it BLANK: usage stats are off for https://kritisen.github.io/brickonaut-networking-academy-v2/ so
 * v2 never reports into v1's GA4 property (G-KP2BVV7B7M). To turn analytics on for v2, create a separate web stream
 * and put its id here (a public identifier). Forking the game? Use your own stream's id, or leave it blank.
 * Empty ('') makes analytics a complete no-op: no Google script is loaded and no requests are made.
 * Analytics also never runs over file://, with Global Privacy Control or Do Not Track on, or when the player
 * switches off Settings → Share anonymous usage stats. Players whose time zone is in the EU/EEA, UK or Switzerland are
 * asked first, and nothing is sent until they say yes (see js/analytics.js).
 */
var GA_MEASUREMENT_ID = '';
