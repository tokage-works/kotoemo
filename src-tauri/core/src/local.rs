//! PC の中だけで、言葉をベクトルにする（ruri-v3-30m の 8 ビット版）。モデルは scripts/model.mjs が取ってくる。

use crate::tokenizer::Tokenizer;
use rten::{Model, NodeId, RunOptions, ThreadPool, Value};
use rten_tensor::NdTensor;
use rten_tensor::prelude::*;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// モデルのファイル名。替えたら、scripts/model.mjs と data/ のベクトルも替える
pub const FILE: &str = "ruri-v3-30m-int8.onnx";
pub const DIM: usize = 256;

/// 開発中とテストで使う、モデルの場所（scripts/model.mjs の保存先）
pub fn dev_path() -> PathBuf {
    let dir = std::env::var_os("KOTOEMO_MODEL_DIR").map_or_else(
        || PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default()).join("kotoemo/model"),
        PathBuf::from,
    );
    dir.join(FILE)
}

pub struct Embedder {
    tokenizer: Tokenizer,
    model: Model,
    input: NodeId,
    mask: NodeId,
    output: NodeId,
    pool: Arc<ThreadPool>,
}

impl Embedder {
    /// `path` はモデルのファイル。失敗の理由は、ログに書けるようにパスを含めない
    pub fn load(path: &Path) -> Result<Self, &'static str> {
        let model = Model::load_file(path).map_err(|_| "モデルを読めない")?;
        let node = |name: &str| model.node_id(name).map_err(|_| "モデルの形が違う");
        Ok(Self {
            tokenizer: Tokenizer::embedded(),
            input: node("input_ids")?,
            mask: node("attention_mask")?,
            output: node("last_hidden_state")?,
            model,
            // 短い言葉を 1 つずつ計算するだけなので、ほかのアプリの邪魔をしないよう 1 本で動かす
            pool: Arc::new(ThreadPool::with_num_threads(1)),
        })
    }

    /// 長さを 1 にそろえたベクトル
    pub fn embed(&self, text: &str) -> Result<Vec<f32>, &'static str> {
        const FAILED: &str = "モデルを動かせない";
        let ids = self.tokenizer.encode(text);
        let shape = [1, ids.len()];
        let mask = NdTensor::<i32, 2>::full(shape, 1);
        let ids = NdTensor::from_data(shape, ids);
        let options = RunOptions::default().with_thread_pool(Some(self.pool.clone()));
        let [out] = self
            .model
            .run_n(
                vec![(self.input, ids.into()), (self.mask, mask.into())],
                [self.output],
                Some(options),
            )
            .map_err(|_| FAILED)?;
        let out = <Value as TryInto<NdTensor<f32, 3>>>::try_into(out).map_err(|_| FAILED)?;
        let [_, words, dim] = out.shape();
        if words == 0 || dim != DIM {
            return Err(FAILED);
        }
        let mut sum = vec![0.0f32; DIM];
        for (i, x) in out.iter().enumerate() {
            sum[i % DIM] += x;
        }
        let length = sum.iter().map(|x| x * x).sum::<f32>().sqrt();
        if !length.is_normal() {
            return Err(FAILED);
        }
        sum.iter_mut().for_each(|x| *x /= length);
        Ok(sum)
    }
}
