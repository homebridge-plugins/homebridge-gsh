# Roadmap

## Backlog

### Show the doorbell on a Google display when it is pressed

**Status: dropped (2026-12-24).** Google's automations don't start on a press of our doorbell, and having the plugin cast the video to a display proved too problematic. The doorbell still announces presses and shows live video when asked for. The notes below are kept for reference.

**Goal:** when someone presses a HomeKit doorbell, a Nest Hub (or other Google display) shows the doorbell's live video, as well as chiming and announcing the visitor.

**What exists today**

- A press is sent to Google as an `ObjectDetection` notification with `objects: { unclassified: 1 }` (`src/types/doorbell.ts`).
- Cameras stream over WebRTC with `GetCameraStream`, with signaling through the cloud server's `/gsh` endpoint (`src/types/camera.ts`, `cameraSignal` in `src/hap.ts`).
- The doorbell and its camera need to be one Google device, with both `CameraStream` and `ObjectDetection`. This was tested as a patch on a live system on 2026-12-20, where the doorbell played in the Google Home phone app. It is now in the plugin.

**What we know**

- Nest displays can play our stream. On 2026-12-20 a Nest Hub Max connected to the Doorbell over WebRTC and received video for about 18 seconds with no packets lost, so WebRTC and our auth token both work there. It offered H.264, VP8, VP9 and AV1, but not H.265.
- A press does not open the video by itself. On 2026-12-20, with the combined device live, three presses were sent to Google and no display asked for the stream in the two minutes after any of them, apart from one request about 90 seconds later that looks like someone opening the app.
- Google's automation docs list a doorbell starter, [`device.event.DoorbellPress`](https://developers.home.google.com/automations/schema/reference/entity/sht_device/doorbell_press_event). They don't say whether third-party doorbells can use it.
- We found no "show camera" action in those docs. The closest is [`assistant.command.OkGoogle`](https://developers.home.google.com/automations/schema/reference/entity/assistant/ok_google_command), which runs a voice command on a chosen display.
- It may not work: a [TP-Link user](https://community.tp-link.com/en/smart-home/forum/topic/850408) tried that with a third-party doorbell. The voice command worked when spoken, but the automation did not show the video.
- Home Assistant users get there by [casting to the display](https://community.home-assistant.io/t/unifi-protect-doorbell-stream-camera-feed-to-google-nest-hub/1026909) over the local network, without Google's automations.

**To test, in this order**

- [x] Say "Hey Google, show the Doorbell" to the display. This works (2026-12-20).
- [x] Create an automation: when the doorbell is pressed, run "show the Doorbell" on the display. **It did not work** (2026-12-20): presses at 15:58:11 and 15:58:53 brought no request from the display. The display also took "show the Doorbell" and "show the Doorbell camera" as film requests ("the trailer is not available"), while "show the status of the Doorbell" opened a page with a Live video button that worked.

```yaml
metadata:
  name: Show the doorbell
  description: Show the doorbell on the display when it is pressed
automations:
  - starters:
      - type: device.event.DoorbellPress
        device: Doorbell - Room Name
    actions:
      - type: assistant.command.OkGoogle
        devices: Kitchen Display - Room Name
        okGoogle: show the Doorbell
```

**Then**

- [ ] If the automation works, document it in the README. No plugin change is needed beyond the combined device.
- Why it didn't: Google never ran the script (its log showed no attempts), although the same presses were announced on the speakers. So Google receives our notifications but does not use them as an automation starter. Either it does not offer `DoorbellPress` for third-party doorbells, or it blocks the device as a starter (its docs block devices below a 90% Report State success rate). Not settled which.
- **Dropped:** having the plugin cast the doorbell to a chosen display when it is pressed. It was tried in #131 and #132, which were closed without merging. It needs a Cast sender in the plugin, a receiver page that plays our WebRTC stream, and a setting for which displays to use.
- [x] Proof of concept, 2026-12-20 (a script on a Mac, not in the plugin): the Doorbell's HomeKit camera stream (672x896 HEVC, via camera-utils' `TierCameraStream`), decrypted with werift's `SrtpSession`, converted by ffmpeg to H.264 HLS in 1-second segments, served over plain HTTP with `Access-Control-Allow-Origin: *`, and cast with the Default Media Receiver (`CC1AD845`). No app registration, HTTPS or RTSP needed. The picture appeared about 9 s after starting and then played without pausing.
  - Keep the audio port open: the camera ends the stream when its audio packets are refused.
  - Send receiver reports and a keyframe request, as the WebRTC bridge does.
  - Ask for the stream as portrait (720x1280): a landscape 1280x720 limit leaves this doorbell only its 336x448 tier.
  - To shorten the delay: cast while the first segments are being made, and start behind the live edge.

**Optional: the spoken announcement**

- [ ] Google builds the announcement from the `objects` in the notification and the device's name. Consider support for `familiar` and `named`, and check the exact wording on a real speaker. HomeKit only reports that the button was pressed, not who pressed it, so this would need another source of information.

**Notes**

- HLS should not be needed: WebRTC already works, and HLS would mean serving video segments through the cloud server.
- The WebRTC answer is returned by the signaling endpoint. It is not a field in the `GetCameraStream` response.

**References:** [Doorbell guide](https://developers.home.google.com/cloud-to-cloud/guides/doorbell), [CameraStream trait](https://developers.home.google.com/cloud-to-cloud/traits/camerastream)
