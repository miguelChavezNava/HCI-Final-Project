# USBPro reception and cooling

The M6e Micro USBPro uses a 25 ms frequency hop time in the North American region. It retains the existing complete channel table and transmit power. Each synchronous inventory lasts 250 ms, followed by 250 ms without a new inventory command. At 55°C or above, the idle interval increases to 750 ms. These are scheduled duty cycles of at most 50% and 25%, respectively; SDK and USB overhead can make the actual duty cycle lower.

The reader still requires a valid temperature at or below 55°C before starting. It stops at 70°C or if temperature data becomes invalid or stale. Cooling alone does not restart a latched thermal stop. Pause wakes the idle wait immediately. The previous hop time is restored when the connection closes.

This addresses frequency-dependent reception: in a controlled two-exposed-tag check at unchanged 20 dBm power, the default 375 ms hop time read both tags together in 6/16 batches. A 25 ms hop time read both in 16/16 batches. This short test does not establish measurement accuracy or guarantee reception after the antenna, copper, or tags move.

The reader records its acquisition policy in session metadata. The controller includes that policy and hop timing in the RF calibration signature, so an old endpoint calibration cannot silently be reused. Recheck the assembled two- and three-exposed-tag positions after installing this change. The saved ruler anchors can then be reused without measuring their distances again. Endpoint recordings take approximately 16 seconds including settling, allowing enough real batches at the warmer duty cycle.

The controller accepts four actual inventory batches over up to 4.5 seconds to accommodate warm operation. Its newest-batch, sensor freshness, contiguous-tag-pattern, and stable-reading checks remain active. Public QR capture still requires a fresh stable estimate. Values selected randomly within a saved tag band remain labelled as simulated within-band estimates.

The manufacturer's [MercuryAPI guide](https://www.jadaktech.com/wp-content/uploads/2024/06/ThingMagic-MercuryAPI-Programmer-Guide-1_37_3.pdf) documents `/reader/region/hopTime`. The implementation changes the hop duration, not the frequencies, region, or transmit power.
