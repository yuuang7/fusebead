#include <BLE2902.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>

#include "fb_protocol.h"

static const char *DEVICE_NAME = "FB-ESP32";
static const char *SERVICE_UUID = "f5f55fa9-95b4-47c8-9c8f-34e8a8e223af";
static const char *WRITE_UUID = "86795b1c-7f96-4142-90ba-cd81f85b2493";
static const char *NOTIFY_UUID = "f92ba5ba-a37a-4432-879d-b6b4b46816ce";

// Demo secret only. Replace it on a real board, and never reuse this value.
static const uint8_t DEMO_SECRET[] = {0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77};

static FbBoard board;
static BLEServer *bleServer = nullptr;
static BLECharacteristic *notifyChar = nullptr;
static bool deviceConnected = false;
static bool notifyEnabled = false;
static uint32_t lastRxMs = 0;
static uint16_t currentMtu = 23;
static uint16_t connId = 0;

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *server) override {
    deviceConnected = true;
    lastRxMs = millis();
    connId = server->getConnId();
    currentMtu = 23;
    fb_board_reset_session(&board);
    server->getAdvertising()->stop();
  }

  void onDisconnect(BLEServer *server) override {
    deviceConnected = false;
    notifyEnabled = false;
    board.encrypted = false;
    fb_board_reset_session(&board);
    server->getAdvertising()->start();
  }

  void onMtuChanged(BLEServer *server, esp_ble_gatts_cb_param_t *param) override {
    currentMtu = param->mtu.mtu;
  }
};

class NotifyCallbacks : public BLEDescriptorCallbacks {
  void onWrite(BLEDescriptor *descriptor) override {
    uint8_t *data = descriptor->getValue();
    notifyEnabled = data && descriptor->getLength() >= 1 && data[0] == 0x01;
  }
};

class WriteCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *characteristic) override {
    if (!notifyEnabled || notifyChar == nullptr) {
      return;
    }
    std::string value = characteristic->getValue();
    const uint8_t *raw = (const uint8_t *)value.data();
    size_t len = value.size();
    if (len >= 9 && raw[0] == FB_MAGIC) {
      uint16_t got = (uint16_t)(raw[len - 2] | (raw[len - 1] << 8));
      if (fb_crc16(raw, len - 2) == got) {
        lastRxMs = millis();
      }
    }
    fb_board_set_time(&board, millis());
    uint8_t reply[FB_MAX_FRAME];
    size_t n = fb_board_handle(&board, raw, len, currentMtu, reply, sizeof(reply));
    if (n == 0) {
      return;
    }
    notifyChar->setValue(reply, n);
    notifyChar->notify();
  }
};

class SecurityCallbacks : public BLESecurityCallbacks {
  uint32_t onPassKeyRequest() override { return 0; }
  void onPassKeyNotify(uint32_t pass_key) override {}
  bool onSecurityRequest() override { return true; }
  void onAuthenticationComplete(esp_ble_auth_cmpl_t cmpl) override {
    board.encrypted = cmpl.success;
  }
  bool onConfirmPIN(uint32_t pin) override { return true; }
};

void setup() {
  Serial.begin(115200);
  fb_board_init(&board, DEMO_SECRET, sizeof(DEMO_SECRET));

  BLEDevice::init(DEVICE_NAME);
  BLEDevice::setEncryptionLevel(ESP_BLE_SEC_ENCRYPT);
  BLEDevice::setSecurityCallbacks(new SecurityCallbacks());
  BLESecurity security;
  security.setAuthenticationMode(ESP_LE_AUTH_REQ_SC_BOND);
  security.setCapability(ESP_IO_CAP_NONE);
  security.setInitEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);

  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new ServerCallbacks());
  BLEService *service = bleServer->createService(SERVICE_UUID);

  BLECharacteristic *writeChar = service->createCharacteristic(
      WRITE_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  writeChar->setAccessPermissions(ESP_GATT_PERM_WRITE_ENCRYPTED);
  writeChar->setCallbacks(new WriteCallbacks());

  notifyChar = service->createCharacteristic(NOTIFY_UUID, BLECharacteristic::PROPERTY_NOTIFY);
  notifyChar->setAccessPermissions(ESP_GATT_PERM_READ_ENCRYPTED);
  BLE2902 *cccd = new BLE2902();
  cccd->setCallbacks(new NotifyCallbacks());
  notifyChar->addDescriptor(cccd);

  service->start();
  BLEAdvertising *advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE_UUID);
  advertising->setScanResponse(true);
  advertising->start();
  Serial.println("FB-ESP32 advertising");
}

void loop() {
  if (deviceConnected && millis() - lastRxMs > 10000) {
    Serial.println("idle timeout");
    bleServer->disconnect(connId);
  }
  delay(50);
}
