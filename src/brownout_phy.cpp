/*
 * Start the radio at low transmit power, after a brownout reset or when the
 * low power setting is on (setup() sets wifiLowPowerStart).
 *
 * ESP-IDF can do this itself (CONFIG_ESP_PHY_REDUCE_TX_POWER), but the
 * prebuilt Arduino core ships with it off, and WiFi.setTxPower() only works
 * once Wi-Fi has started, which is too late when starting it is what pulls the
 * supply down. So the linker sends ESP-IDF's call to the radio's init function
 * through here (-Wl,--wrap=register_chipv7_phy in platformio.ini, which also
 * defines OI_WRAP_PHY_INIT), and this does what that option would have done.
 */
#ifdef OI_WRAP_PHY_INIT

#include <string.h>
#include "esp_err.h"
#include "esp_phy_init.h"
#include "phy_init_data.h" // PHY_TX_POWER_*: the right offsets for each chip

extern bool wifiLowPowerStart; // esp32-web-interface.ino

extern "C" int __real_register_chipv7_phy(const esp_phy_init_data_t* init,
                                          esp_phy_calibration_data_t* cal,
                                          esp_phy_calibration_mode_t mode);

extern "C" int __wrap_register_chipv7_phy(const esp_phy_init_data_t* init,
                                          esp_phy_calibration_data_t* cal,
                                          esp_phy_calibration_mode_t mode)
{
  if (!wifiLowPowerStart) return __real_register_chipv7_phy(init, cal, mode);
  // static: the IDF's copy lives in flash, and a failed allocation here would
  // mean starting at full power
  static esp_phy_init_data_t low;
  // PHY_TX_POWER_LOWEST is 13 dBm, the same limit applyWifiTxPower() sets
  memcpy(&low, init, sizeof(low));
  memset(&low.params[PHY_TX_POWER_OFFSET], PHY_TX_POWER_LOWEST, PHY_TX_POWER_NUM);
  return __real_register_chipv7_phy(&low, cal, mode);
}

#endif
