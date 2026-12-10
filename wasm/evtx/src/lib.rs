use evtx::{EvtxParser, ParserSettings};
use js_sys::Function;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn read_evtx(bytes: Vec<u8>, on_record: &Function) -> Result<u32, JsValue> {
    let settings = ParserSettings::default()
        .validate_checksums(true)
        .separate_json_attributes(true)
        .indent(true)
        .recover_records(false);
    let mut parser = EvtxParser::from_buffer(bytes)
        .map_err(|_| JsError::new("Invalid EVTX header"))?
        .with_configuration(settings);
    let mut failures = 0;

    for result in parser.records_json() {
        match result {
            Ok(record) => {
                on_record.call2(
                    &JsValue::UNDEFINED,
                    &JsValue::from_str(&record.data),
                    &JsValue::from_str(&record.timestamp.to_string()),
                )?;
            }
            Err(_) => failures += 1,
        }
    }

    Ok(failures)
}
