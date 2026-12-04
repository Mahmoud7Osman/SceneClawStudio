import React from 'react';
import Modal from './Modal.jsx';
import Icon from './Icon.jsx';

// Play an audio / video file or look at an image, straight from the Files window.
export default function MediaPreview({ url, name, type, onClose }) {
  return (<Modal wide title={name} onClose={onClose}>
    <div className="mp">
      {type === 'video' && <video src={url} controls autoPlay playsInline className="mp-video" />}
      {type === 'audio' && <div className="mp-audio"><span className="mp-ico"><Icon name="music" size={34} /></span><audio src={url} controls autoPlay /></div>}
      {type === 'image' && <img src={url} alt={name} className="mp-img" />}
    </div>
  </Modal>);
}
