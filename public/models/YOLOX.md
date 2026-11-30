# YOLOX-Nano vehicle detector

The live camera watcher uses the unmodified 416 × 416 ONNX export from Megvii’s YOLOX 0.1.1rc0 release. The model detects vehicles and people in camera tiles on the device. RideLens estimates approach and lane position separately from a sequence of detections and recent rider speed.

- [Original weights](https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_nano.onnx)
- [Upstream inference reference](https://github.com/Megvii-BaseDetection/YOLOX/tree/main/demo/ONNXRuntime)
- Apache 2.0 license in `LICENSE-yolox.txt`
- SHA-256 `c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d`
